#!/usr/bin/env node
/**
 * EXAM-INTAKE-1 E2 (screens 2–4, readers by explicit mappings, 308s) — DB gate EXAM-INTAKE-E2-LIVE. READ ONLY: service-role
 * selects and read RPCs, no write, no transaction. The REAL TypeScript readers are loaded as they are (transpiled); the
 * only stubs: "server-only", next/cache (no cache), the server client (= the service-role client) and the admin guard.
 *   L-0 E2 adds NO migration (after 154 only 155 TEST-CONTENT-PUBLIC-COUNT and 156 FEEDBACK-1, each with its own gate) and changes
 *       NO database function: fn_exam_course_outline, fn_exam_syllabus_read_model, fn_taxonomy_outline_set hash to 154's
 *       definitions — or, once 155 is APPLIED, the outline and the read model to 155's (pinned in both gates)
 *   L-1 SSC CGL course + read model unchanged by E2: every reader of the course / read model is byte-identical to main;
 *       the CGL course and read model are read through those RPCs (counts reported) and mapped 147 SUBTOPIC / 0 TOPIC
 *   L-2 explicit-mapping lesson-page rule on real data: for EVERY active exam with a published syllabus, every node of its
 *       course (fn_exam_course_outline) lists that exam on its lesson page (explicitExamUnits = the lesson page's reader)
 *       and no lesson-page exam is outside that exam's mapped ∪ CONCEPT-children set
 *   L-3 LABELS upward (owner, 2026-12-04): every unmapped CGL topic above a mapped subtopic lists SSC CGL on its lesson
 *       page again (coveringExamUnits) while its CONTENT membership stays empty (explicitExamUnits); a CGL-subject topic
 *       with nothing mapped in its branch does not list CGL
 *   L-4 the exam topic route: a mapped CGL subtopic → the page; /exams/ssc-cgl/quantitative-aptitude/number-system → the
 *       page (200) listing exactly CGL's mapped Number System subtopics, no unmapped sibling, and NOT the topic's own
 *       (test-content) lesson; a node whose ancestor alone is mapped → 308 to /learn/<path> (when one exists); a node of
 *       a subject CGL does not map at all → 404 (null); L-4h a real CGL topic with mapped AND unmapped subtopics lists
 *       only the mapped ones (the negative control on real data)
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
/** 155 (TEST-CONTENT-PUBLIC-COUNT) re-creates the outline and the read model — pinned in its own gate too */
const MD5_155 = { outline: '2592ebe08d632f20289726194f0e34bc', read_model: '2b942c489f0ec5ae94e5fad94d4a2da8' };
/** EXAM-QUESTION-LINK-1 (159): the read model counts questions by q.exam_id */
const MD5_159_READ_MODEL = '7e97fc794d58672136dbb3f311f0a31e';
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
    // E2 adds no migration: none named for E2, and every migration after 154 belongs to its own change, with its own gate
    // (155 TEST-CONTENT-PUBLIC-COUNT → TEST-CONTENT-155-LIVE; 156 FEEDBACK-1 → FEEDBACK-1-LIVE)
    const OWN = [/000155_test_content_public_count\.sql$/, /000156_visitor_feedback\.sql$/, /000157_pattern_intake_p1\.sql$/,
      /000158_exam_question_link_1\.sql$/, /000159_exam_question_link_2\.sql$/, // 158 / 159 → EXAM-QUESTION-LINK (+ -LOCAL)
      /000160_mock_safety_1\.sql$/, // 160 → MOCK-SAFETY-LIVE (PINNED-GATES-1)
      /000161_section_choice_group\.sql$/, // 161 → SECTION-CHOICE-GROUP-LIVE (PINNED-GATES-1)
      /000162_syllabus_alias_guard\.sql$/, // 162 → SYLLABUS-ALIAS-GUARD-LIVE (PINNED-GATES-1)
      /000163_mock_medium\.sql$/, // 163 → MOCK-MEDIUM-LIVE (PINNED-GATES-1)
      /000164_question_subtopic_map\.sql$/, // 164 → QUESTION-SUBTOPIC-MAP-LIVE (PINNED-GATES-1)
      /000165_merge_skip_subtopic_suggestions\.sql$/, // 165 → TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (PINNED-GATES-1)
      /000166_qa_fixture_topic\.sql$/, // 166 → the permanent QA bank topic; SEC-HARDEN-167-LIVE (preflight + FX/BT) and every _qa-mock gate
      /000167_security_hardening\.sql$/, // 167 → SEC-HARDEN-167-LIVE (PINNED-GATES-1)
      /000168_taxonomy_merge_qa_fixture_guard\.sql$/, // 168 → TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE (PINNED-GATES-1)
      /000169_content_purge_full\.sql$/, // 169 → CONTENT-PURGE-169-LIVE (PINNED-GATES-1)
      /000170_qa_fixture_null_tier\.sql$/, // 170 → PAY1-B6-LIVE (B-4, N-1..N-3) + QA-NULL-TIER-170 (PINNED-GATES-1)
      /000171_knowledge_approve_from_state\.sql$/, // 171 → ADMIN-SEC-1-LIVE + ADMIN-SEC-1 (PINNED-GATES-1)
      /000172_admin_data_1\.sql$/, // 172 → ADMIN-DATA-1-LIVE + ADMIN-DATA-1 (PINNED-GATES-1)
      /000173_question_images\.sql$/, // 173 → QF1-DB + BULK-IMPORT-IMAGES (PINNED-GATES-1)
      /000174_past_paper_details\.sql$/, // 174 → QF1-DB + QBKEY1 K-6 + IMPORTER-POLISH-B (PINNED-GATES-1)
      /000175_duplicate_option_set\.sql$/, // 175 → QF1-DB + IMPORTER-FIXPACK-LOCAL + IMPORTER-FIXPACK (PINNED-GATES-1)
      /000176_cycle_dates_tentative\.sql$/, // 176 → ADMIN-DATA-1-LIVE AD-6 + CYCLE-AI-PREFILL (PINNED-GATES-1)
      /000177_onboard_1\.sql$/, // 177 → ONBOARD-1-LIVE + ONBOARD-1 + USERNAME-1-LIVE (PINNED-GATES-1)
      /000178_team_access_model\.sql$/, // 178 → RBAC-178-LIVE + RBAC-178 (PINNED-GATES-1)
      /000179_team_access_switch\.sql$/, // 179 → RBAC-SWITCH-LIVE + RBAC-179 (PINNED-GATES-1)
      /000180_team_overview_read\.sql$/, // 180 → RBAC-180-LIVE + RBAC-180 (PINNED-GATES-1)
      /000181_account_deletion\.sql$/, // 181 → PRIVACY-181-LIVE + PRIVACY-1-A (PINNED-GATES-1; owner 23 Dec 2026)
      /000182_pay1_p1_catalogue_v2\.sql$/, // 182 → PAY1-P1-LIVE + PAY1-P1 (PINNED-GATES-1; owner 24 Dec 2026)
      /000183_onboard_1_c\.sql$/, // 183 → ONBOARD-1-C-LIVE + ONBOARD-1-C (PINNED-GATES-1; owner 24 Dec 2026)
      /000185_deleted_user_auth_row\.sql$/, // 185 → PRIVACY-185-LIVE (INC-11 fix-forward; owner 23 Dec 2026)
      /000184_mfa_session_bound\.sql$/, // 184 → MFA-SESSION-BOUND-LIVE + MFA-SIGNOUT-LIVE (PINNED-GATES-1; dispatch 51134986031 L-0a)
      /000186_otp_attempt_limit\.sql$/, // 186 → OTP-ATTEMPT-186-LIVE + OTP-ATTEMPT-LIMIT (PINNED-GATES-1; owner 25 Dec 2026)
      /000187_onboard_fix_1_profile\.sql$/, // 187 → ONBOARD-FIX-1-B-LIVE + ONBOARD-FIX-1-B (PINNED-GATES-1; owner go DB 26 Dec 2026)
      /000188_onboard_fix_1_deletion\.sql$/, // 188 → ONBOARD-FIX-1-B-LIVE + ONBOARD-FIX-1-B + PRIVACY-181-LIVE (PINNED-GATES-1)
      /000189_signed_in_devices\.sql$/, // 189 → SIGNED-IN-DEVICES-LIVE + SIGNED-IN-DEVICES-AUTH-LIVE + SIGNED-IN-DEVICES (PINNED-GATES-1; owner go DB 26 Dec 2026)
      /000190_passage_groups_p1\.sql$/, // 190 → PASSAGE-GROUPS-P1-LIVE + PASSAGE-GROUPS-P1 + QBKEY1 K-6 (PINNED-GATES-1; owner go DB 26 Dec 2026)
      /000192_passage_groups_p2a\.sql$/, // 192 → PASSAGE-GROUPS-P2A-LIVE + PASSAGE-GROUPS-P2A (PINNED-GATES-1; P2a build 28 Dec 2026)
      /000193_mock_rules_2a\.sql$/, // 193 → MOCK-RULES2A-LIVE + MOCK-RULES2A (PINNED-GATES-1; owner go 27 Dec 2026)
      /000194_passage_groups_p2b\.sql$/, // 194 → PASSAGE-GROUPS-P2B-LIVE + PASSAGE-GROUPS-P2B + SEC-HARDEN-167-LIVE SH-0b (PINNED-GATES-1; owner go DB 29 Dec 2026; dispatch 52556731600 L-0a)
      /000197_topic_mastery_status\.sql$/, // 197 → TOPIC-MASTERY-197-LIVE (TOPIC-MASTERY-1, PINNED-GATES-1; owner 1 Jan 2027: above 196 and 195, as CA-8.4's 196, so the 195 line — CA75-RESILIENCE's anchor — stays last)
      /000196_ca_question_freshness\.sql$/, // 196 → CA84-LIVE + CA-8-4 (CA-8.4, PINNED-GATES-1; owner decisions 31 Dec 2026; above 195 so its pinned line stays)
      /000195_ca_sync_run_log\.sql$/]; // 195 → CA75-LIVE + CA75-RESILIENCE (CA-8.1, PINNED-GATES-1; owner brief 30 Dec 2026)
    const afterE1 = migs.filter((m) => m.slice(0, 14) > '20261204000154');
    check('L-0a E2 adds no migration (after 154 only 155 TEST-CONTENT-PUBLIC-COUNT, 156 FEEDBACK-1 and 157 PATTERN-INTAKE-P1, each with its own gate)', !migs.some((m) => /exam_intake_e2/.test(m)) && afterE1.every((m) => OWN.some((rx) => rx.test(m))), afterE1.join(', '));
    const live = {};
    for (const [k, sig] of Object.entries(SIGS)) live[k] = (await q(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig]))[0].m;
    // with 155 applied, the outline and the read model are 155's (its gate pins them); E2 still changes no function
    const has155 = (await q(`select count(*)::int n from public.schema_migration_ledger where filename = '20261204000155_test_content_public_count.sql' and status = 'APPLIED'`))[0].n > 0;
    const has159 = (await q(`select count(*)::int n from public.schema_migration_ledger where filename = '20261206000159_exam_question_link_2.sql' and status = 'APPLIED'`))[0].n > 0;
    const want = has155 ? { ...POST_MD5, outline: MD5_155.outline, read_model: has159 ? MD5_159_READ_MODEL : MD5_155.read_model } : POST_MD5;
    check(`L-0b course outline / read model / outline_set = the ${has155 ? '155 / 155 / 154' : '154'} definitions (E2 changes no function)`, Object.keys(want).every((k) => live[k] === want[k]), JSON.stringify(live));

    // ---------------------------------------------------------------- L-1
    // L-1a-BASE (owner, 2026-12-06): compare against origin/main (what production runs); a local `main` branch can be
    // stale on a developer machine. CI's checkout has origin/main; fall back to main only when it is absent.
    let base = 'origin/main';
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'], { cwd: ROOT, stdio: 'pipe' });
    } catch {
      base = 'main';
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
    const notListed = [];
    const contentListed = [];
    await pool(topics, async (t) => {
      const cov = await M.coveringExamUnits(SB, { id: t.id, nodeType: 'TOPIC', parentId: null, hierarchyPath: t.hierarchy_path }, cgl.id);
      if (!cov.units.length) notListed.push(t.hierarchy_path);
      if ((await M.explicitExamUnits(SB, { id: t.id, nodeType: 'TOPIC', parentId: null }, cgl.id)).length) contentListed.push(t.hierarchy_path);
    });
    check(`L-3a ${topics.length} unmapped CGL topic(s) above mapped subtopics list SSC CGL again (labels: node or descendant)`, topics.length > 0 && notListed.length === 0, `topics ${topics.length}; not listed: ${notListed.slice(0, 8).join('; ')}`);
    check('L-3b … and their CONTENT membership stays empty (explicit downward: no topic enters the course)', contentListed.length === 0, contentListed.slice(0, 8).join('; '));
    const bare = (await q(`select t.id, t.hierarchy_path from public.canonical_taxonomy_nodes t
       where t.node_type = 'TOPIC' and t.is_active and not t.is_internal
         and t.root_subject_id in (select c.root_subject_id from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
              join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active
              join public.canonical_taxonomy_nodes c on c.id = m.canonical_node_id where c.root_subject_id is not null)
         and not exists (select 1 from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
              join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active
              join public.canonical_taxonomy_nodes c on c.id = m.canonical_node_id
             where c.id = t.id or c.hierarchy_path like t.hierarchy_path || '.%')
       order by 2 limit 1`, [cgl.id]))[0];
    if (bare) {
      const cov = await M.coveringExamUnits(SB, { id: bare.id, nodeType: 'TOPIC', parentId: null, hierarchyPath: bare.hierarchy_path }, cgl.id);
      check('L-3c a CGL-subject topic with nothing mapped in its branch does not list SSC CGL', cov.units.length === 0, bare.hierarchy_path);
    } else console.log('INFO  L-3c every topic of the CGL subjects has a mapped descendant');

    const seg = (p) => p.split('.');
    // a mapped subtopic with a servable lesson (so the master page exists)
    const pageSub = (await q(`select s.hierarchy_path from public.fn_servable_node_lessons() l join public.canonical_taxonomy_nodes s on s.id = l.node_id
        where s.node_type = 'SUBTOPIC' and s.id = any($1::uuid[]) order by 1 limit 1`, [[...courseOf.get(cgl.id)]]))[0];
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
    // L-4b the owner's page: /exams/ssc-cgl/quantitative-aptitude/number-system
    const NS = 'quantitative-aptitude.number-system';
    const ns = (await q(`select id from public.canonical_taxonomy_nodes where hierarchy_path = $1 and is_active`, [NS]))[0];
    if (ns) {
      const kids = await q(`select c.id, c.name, c.hierarchy_path,
          exists (select 1 from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
                   join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $2 and v.status = 'PUBLISHED' and v.is_active
                   join public.canonical_taxonomy_nodes x on x.id = m.canonical_node_id
                  where x.id = c.id or x.hierarchy_path like c.hierarchy_path || '.%') mapped
          from public.canonical_taxonomy_nodes c where c.parent_id = $1 and c.is_active and not c.is_internal order by c.hierarchy_path`, [ns.id, cgl.id]);
      const r = await T.resolveExamTopic(CGL, seg(NS));
      const d = r && r.kind === 'page' ? r.data : null;
      const expected = kids.filter((k) => k.mapped && (!d || k.id !== d.node.lessonNodeId)).map((k) => `/exams/${CGL}/${seg(k.hierarchy_path).join('/')}`).sort();
      const got = d ? d.children.map((c) => c.href).sort() : [];
      const unmapped = kids.filter((k) => !k.mapped).map((k) => `/exams/${CGL}/${seg(k.hierarchy_path).join('/')}`);
      check(`L-4b /exams/${CGL}/quantitative-aptitude/number-system → the page (200), the topic itself unmapped`, Boolean(d) && d.selfMapped === false, JSON.stringify(r && { kind: r.kind }));
      check(`L-4c … lists exactly CGL's ${expected.length} mapped Number System subtopic(s)`, Boolean(d) && expected.length > 0 && JSON.stringify(got) === JSON.stringify(expected), JSON.stringify({ got: got.length, expected: expected.length }));
      if (unmapped.length) check(`L-4d … no unmapped sibling subtopic appears (${unmapped.length} unmapped)`, Boolean(d) && !got.some((h) => unmapped.includes(h)), unmapped.filter((h) => got.includes(h)).join('; '));
      else console.log('INFO  L-4d every Number System subtopic is mapped by CGL: the unmapped-sibling case is covered offline (R-5b, N-10)');
      check('L-4e … and not the topic\'s own (test-content) lesson summary', Boolean(d) && d.lesson === null, JSON.stringify(d && d.lesson && d.lesson.href));
    } else check('L-4b Number System exists', false, NS);

    // L-4h the negative control on real data: a CGL topic with BOTH a mapped and an unmapped subtopic lists only the mapped
    const mixed = (await q(`with mapped as (
          select distinct x.id, x.hierarchy_path from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
            join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active
            join public.canonical_taxonomy_nodes x on x.id = m.canonical_node_id),
        kids as (
          select c.parent_id, c.id, c.hierarchy_path,
                 exists (select 1 from mapped where mapped.id = c.id or mapped.hierarchy_path like c.hierarchy_path || '.%') is_mapped
            from public.canonical_taxonomy_nodes c join public.canonical_taxonomy_nodes t on t.id = c.parent_id and t.node_type = 'TOPIC' and t.is_active and not t.is_internal
           where c.is_active and not c.is_internal and c.node_type = 'SUBTOPIC')
        select t.hierarchy_path, array_agg(k.hierarchy_path) filter (where not k.is_mapped) unmapped, array_agg(k.hierarchy_path) filter (where k.is_mapped) mapped_kids
          from kids k join public.canonical_taxonomy_nodes t on t.id = k.parent_id
         group by t.hierarchy_path having bool_or(k.is_mapped) and bool_or(not k.is_mapped) order by 1 limit 1`, [cgl.id]))[0];
    if (mixed) {
      const r = await T.resolveExamTopic(CGL, seg(mixed.hierarchy_path));
      const d = r && r.kind === 'page' ? r.data : null;
      const href = (p) => `/exams/${CGL}/${seg(p).join('/')}`;
      const got = new Set(d ? d.children.map((c) => c.href) : []);
      const leaked = mixed.unmapped.map(href).filter((h) => got.has(h));
      const missingKids = mixed.mapped_kids.map(href).filter((h) => !got.has(h));
      // a flagged topic serves one subtopic's lesson at the topic URL: that one subtopic is the page itself, not a child
      const allowMissing = d && d.node.lessonNodeId !== d.node.id ? 1 : 0;
      check(`L-4h a CGL topic with ${mixed.mapped_kids.length} mapped and ${mixed.unmapped.length} unmapped subtopic(s): the page lists the mapped ones, never an unmapped sibling`, Boolean(d) && leaked.length === 0 && missingKids.length <= allowMissing, JSON.stringify({ leaked: leaked.length, missing: missingKids.length }));
    } else console.log('INFO  L-4h no CGL topic has both mapped and unmapped subtopics: the unmapped-sibling case is covered offline (R-5b, N-10)');

    // L-4f the 308: neither the node nor a descendant is mapped, an ancestor is (any exam)
    const anc = (await q(`select e.slug, n.hierarchy_path from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
        join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.status = 'PUBLISHED' and v.is_active
        join public.exams e on e.id = v.exam_id and e.is_active
        join public.canonical_taxonomy_nodes a on a.id = m.canonical_node_id
        join public.canonical_taxonomy_nodes n on n.hierarchy_path like a.hierarchy_path || '.%' and n.is_active and not n.is_internal
             and n.node_type in ('TOPIC','SUBTOPIC') and n.parent_id is not null
       where not exists (select 1 from public.exam_syllabus_canonical_mappings m2 join public.exam_syllabus_nodes sn2 on sn2.id = m2.syllabus_node_id
              join public.exam_syllabus_versions v2 on v2.id = sn2.syllabus_version_id and v2.exam_id = v.exam_id and v2.status = 'PUBLISHED' and v2.is_active
              join public.canonical_taxonomy_nodes x on x.id = m2.canonical_node_id
             where x.id = n.id or x.hierarchy_path like n.hierarchy_path || '.%')
       order by 1, 2 limit 1`))[0];
    if (anc) {
      const r = await T.resolveExamTopic(anc.slug, seg(anc.hierarchy_path));
      check('L-4f a node whose ancestor alone is mapped → 308 to its /learn page', r && r.kind === 'learn' && r.href === `/learn/${seg(anc.hierarchy_path).join('/')}`, JSON.stringify(r && (r.kind === 'learn' ? r : { kind: r.kind })));
    } else console.log('INFO  L-4f no node has only a mapped ancestor (no exam maps a topic above an unmapped subtopic): the 308 branch is covered offline (R-3, N-6)');
    if (unrelated) {
      const r = await T.resolveExamTopic(CGL, seg(unrelated.hierarchy_path));
      check('L-4g a node of a subject CGL does not map → 404 (null)', r === null, JSON.stringify(r && { kind: r.kind }));
    } else console.log('INFO  L-4g no lesson outside the CGL subjects');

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
