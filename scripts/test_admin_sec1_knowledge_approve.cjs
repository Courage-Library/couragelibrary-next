#!/usr/bin/env node
/**
 * ADMIN-SEC-1 (offline) — KNOWLEDGE-APPROVE-FROM-STATE: Exam Knowledge "Approve" is decided on the server from SAVED
 * review state, never from values the browser sends. Each check has negative controls (the rule must fail on a broken
 * copy). The SQL behaviour itself is proven on the database by ADMIN-SEC-1-LIVE (scripts/live/test_admin_sec1_knowledge_approve.cjs).
 *
 *   S-01 migration: exam_doc_review_checks with RLS ENABLED, NO policy, REVOKE ALL from PUBLIC / anon / authenticated,
 *        grants only to service_role; points limited to c1..c10; one row per (version, reviewer, point)
 *   S-02 fn_exam_doc_approve: row lock, same document, IN_REVIEW + unpublished, latest version, the ACTOR's 10 points saved
 *        after the last change, conditional update, audit row in the same function; fn_exam_doc_review_check_set: only
 *        IN_REVIEW, bulk = all 10; both INVOKER, search_path '', EXECUTE service_role only; no SECURITY DEFINER anywhere
 *   S-03 rollback drops exactly the 3 objects; the migration touches no other table / policy / grant
 *   S-04 service: invalid ids / points / partial bulk refused before the database; RPC args exactly the server's; raw
 *        database messages never returned
 *   S-05 actions: forged checklist / actor / bulk ignored (reviewer from the session); 9/10 and other refusals come from
 *        the saved state (the action has no checklist input); status action refuses APPROVED + PUBLISHED; signed-out and
 *        non-admin (guard refusal) reach nothing
 *   S-06 UI: no client checklist reaches the server; the page shows the reviewer's SAVED points (actor from the session)
 *   S-07 TYPES-1 quarantine registered until the migration + db:types; live gate's pure rules (refuse / leftover /
 *        cleanup by created ids) with negative controls
 *   G-1  registered in the CI offline list
 * Run: node scripts/test_admin_sec1_knowledge_approve.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const sqlCode = (s) => s.replace(/--.*$/gm, '');

const DRAFT_DIR = 'docs/database/drafts';
const applied = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).find((f) => /_knowledge_approve_from_state\.sql$/.test(f));
const MIG = applied ? `supabase/migrations/${applied}` : `${DRAFT_DIR}/NNN_draft_knowledge_approve_from_state.sql`;
const RB = applied ? 'docs/database/rollback/171_rollback.sql' : `${DRAFT_DIR}/NNN_draft_knowledge_approve_from_state_rollback.sql`;
const SVC = 'services/exam-knowledge/knowledge-approval.server.ts';
const ACTIONS = 'actions/admin-exam-knowledge.actions.ts';
const DOC = 'components/admin/knowledge/knowledge-document.tsx';
const PAGE = 'app/(site)/admin/knowledge/[id]/page.tsx';
const STAFF_KEYS = require('./lib/rbac-access-fixture.cjs').readPresets(path.resolve(__dirname, '..')).presets.staff.permissions;

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      const note = await fn();
      passed++;
      console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
    }
  });
}
const assert = (c, m) => { if (!c) throw new Error(m); };
let controls = 0;
const fires = async (rule, label) => {
  let threw = false;
  try { await rule(); } catch (e) { if (e && e.setup) throw e; threw = true; }
  assert(threw, `negative control did not fire: ${label}`);
  controls++;
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 80)}" not in the source`), { setup: true });
  return src.replace(a, b);
};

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
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      if (id === 'server-only') return {};
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const TEN = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
const V1 = '22222222-2222-4222-8222-222222222222';
const D1 = '33333333-3333-4333-8333-333333333333';
const ACTOR = '11111111-1111-4111-8111-111111111111';
const EVIL = '99999999-9999-4999-8999-999999999999';

/** the body of one plpgsql function in the migration text */
const fnBody = (sql, name) => {
  const i = sql.indexOf(`CREATE FUNCTION public.${name}(`);
  if (i < 0) return '';
  const a = sql.indexOf('$$', i);
  const b = sql.indexOf('$$', a + 2);
  return sql.slice(i, b + 2);
};

// ================================================================ S-01
test('S-01 table: RLS ENABLED, no policy, no grants to PUBLIC / anon / authenticated, service_role only; points c1..c10; one row per (version, reviewer, point)', async () => {
  const rule = (raw) => {
    const s = sqlCode(raw);
    assert(/CREATE TABLE public\.exam_doc_review_checks \(/.test(s), 'table missing');
    assert(/ALTER TABLE public\.exam_doc_review_checks ENABLE ROW LEVEL SECURITY;/.test(s), 'RLS not enabled');
    assert(!/CREATE POLICY[^;]*exam_doc_review_checks/i.test(s) && !/DISABLE ROW LEVEL SECURITY/i.test(s), 'a policy / RLS off');
    assert(/REVOKE ALL ON public\.exam_doc_review_checks FROM PUBLIC, anon, authenticated, service_role;/.test(s), 'client privileges not revoked');
    const grants = s.match(/GRANT [^;]* ON public\.exam_doc_review_checks TO [^;]*;/g) || [];
    assert(grants.length === 1 && /TO service_role;$/.test(grants[0]), `grants: ${JSON.stringify(grants)}`);
    assert(/point_id\s+text\s+NOT NULL CHECK \(point_id IN \('c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'\)\)/.test(s), 'points not limited to c1..c10');
    assert(/PRIMARY KEY \(version_id, reviewer_id, point_id\)/.test(s), 'primary key');
    assert(/version_id\s+uuid\s+NOT NULL REFERENCES public\.exam_doc_versions \(id\) ON DELETE CASCADE/.test(s) && /reviewer_id uuid\s+NOT NULL REFERENCES auth\.users \(id\)/.test(s), 'foreign keys');
  };
  const src = read(MIG);
  rule(src);
  await fires(() => rule(swap(src, 'ALTER TABLE public.exam_doc_review_checks ENABLE ROW LEVEL SECURITY;', '')), 'RLS removed');
  await fires(() => rule(src + '\nCREATE POLICY "x" ON public.exam_doc_review_checks FOR SELECT TO authenticated USING (true);'), 'policy added');
  await fires(() => rule(swap(src, 'REVOKE ALL ON public.exam_doc_review_checks FROM PUBLIC, anon, authenticated, service_role;', 'REVOKE ALL ON public.exam_doc_review_checks FROM PUBLIC, service_role;')), 'authenticated keeps default grants');
  await fires(() => rule(src + '\nGRANT SELECT ON public.exam_doc_review_checks TO authenticated;'), 'grant to authenticated');
  await fires(() => rule(swap(src, "'c9', 'c10'))", "'c9', 'c10', 'c11'))")), 'unknown point allowed');
  return `${MIG.startsWith('supabase') ? 'applied' : 'draft'} migration`;
});

// ================================================================ S-02
test('S-02 functions: approve locks, checks document / IN_REVIEW / latest / the actor\'s 10 saved points after the last change, audits in the same transaction; INVOKER, search_path \'\', service_role only', async () => {
  const rule = (raw) => {
    const s = sqlCode(raw);
    assert(!/SECURITY DEFINER/i.test(s), 'SECURITY DEFINER added');
    const ap = fnBody(s, 'fn_exam_doc_approve');
    const cs = fnBody(s, 'fn_exam_doc_review_check_set');
    assert(ap && cs, 'functions missing');
    for (const [n, b] of [['approve', ap], ['check_set', cs]]) assert(/LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''/.test(b), `${n}: not INVOKER with search_path ''`);
    assert(/FROM public\.exam_doc_versions WHERE id = p_version_id FOR UPDATE;/.test(ap), 'approve: no row lock');
    assert(/IF v\.document_id <> p_document_id THEN\s*RAISE EXCEPTION 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT'/.test(ap), 'approve: document not checked');
    assert(/IF v\.is_published OR v\.review_status <> 'IN_REVIEW' THEN\s*RAISE EXCEPTION 'KNOWLEDGE_APPROVE_NOT_IN_REVIEW'/.test(ap), 'approve: from-status not checked');
    assert(/n\.document_id = v\.document_id AND n\.version_number > v\.version_number\) THEN\s*RAISE EXCEPTION 'KNOWLEDGE_APPROVE_STALE'/.test(ap), 'approve: stale version not refused');
    assert(/WHERE c\.version_id = v\.id AND c\.reviewer_id = p_actor_id AND c\.checked_at >= v\.updated_at;/.test(ap), 'approve: not the actor\'s points after the last change');
    assert(/IF v_count <> 10 THEN\s*RAISE EXCEPTION 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE'/.test(ap), 'approve: 10 saved points not required');
    assert(/SET review_status = 'APPROVED', approved_by_user_id = p_actor_id[^;]*WHERE id = v\.id AND review_status = 'IN_REVIEW';/.test(ap), 'approve: update not conditional');
    assert(/INSERT INTO public\.admin_audit_logs[^;]*'EXAM_KNOWLEDGE_APPROVE'[^;]*'checklist', v_points[^;]*'bulkConfirmed', v_bulk/.test(ap), 'approve: audit row not in the same function');
    assert(ap.indexOf('KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE') < ap.indexOf('UPDATE public.exam_doc_versions'), 'approve: update before the checks');
    assert(/IF v_published OR v_status <> 'IN_REVIEW' THEN\s*RAISE EXCEPTION 'KNOWLEDGE_CHECK_NOT_IN_REVIEW'/.test(cs), 'check_set: not limited to IN_REVIEW');
    assert(/IF p_via_bulk AND \(p_checked IS NOT TRUE OR \(SELECT count\(DISTINCT id\) FROM unnest\(p_point_ids\) AS x\(id\)\) <> 10\) THEN/.test(cs), 'check_set: partial bulk');
    assert(/c\.reviewer_id = p_actor_id AND c\.point_id = ANY \(p_point_ids\)/.test(cs), 'check_set: clears other reviewers');
    for (const sig of ['fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean)', 'fn_exam_doc_approve(uuid, uuid, uuid, text)']) {
      assert(s.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`), `${sig}: EXECUTE not revoked`);
      const g = s.match(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig.replace(/[()[\]]/g, '\\$&')} TO ([^;]*);`, 'g')) || [];
      assert(g.length === 1 && /TO service_role;$/.test(g[0]), `${sig}: EXECUTE grants ${JSON.stringify(g)}`);
    }
  };
  const src = read(MIG);
  rule(src);
  const cases = [
    ['FOR UPDATE;', ';', 'no row lock'],
    ["    IF v.document_id <> p_document_id THEN\n        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT'", "    IF false THEN\n        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT'", 'other document accepted'],
    ["IF v.is_published OR v.review_status <> 'IN_REVIEW' THEN", "IF v.is_published THEN", 'any status accepted'],
    ['AND n.version_number > v.version_number', 'AND n.version_number > v.version_number + 1000', 'stale accepted'],
    ['AND c.reviewer_id = p_actor_id AND c.checked_at >= v.updated_at;', 'AND c.checked_at >= v.updated_at;', "another reviewer's points count"],
    [' AND c.reviewer_id = p_actor_id AND c.checked_at >= v.updated_at;', ' AND c.reviewer_id = p_actor_id;', 'checks older than the last change count'],
    ['IF v_count <> 10 THEN', 'IF v_count < 9 THEN', '9/10 accepted'],
    ["     WHERE id = v.id AND review_status = 'IN_REVIEW';", '     WHERE id = v.id;', 'unconditional update'],
    ["'EXAM_KNOWLEDGE_APPROVE', 'exam_doc_versions'", "'EXAM_KNOWLEDGE_UPDATE', 'exam_doc_versions'", 'wrong audit action'],
    ["    IF v_published OR v_status <> 'IN_REVIEW' THEN", '    IF v_published THEN', 'checks saved outside review'],
    ['LANGUAGE plpgsql SECURITY INVOKER SET search_path = \'\'\nAS $$\nDECLARE\n    v public', 'LANGUAGE plpgsql SECURITY DEFINER SET search_path = \'\'\nAS $$\nDECLARE\n    v public', 'DEFINER'],
    ['GRANT EXECUTE ON FUNCTION public.fn_exam_doc_approve(uuid, uuid, uuid, text) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_exam_doc_approve(uuid, uuid, uuid, text) TO service_role, authenticated;', 'authenticated may approve'],
  ];
  for (const [a, b, label] of cases) await fires(() => rule(swap(src, a, b)), label);
  return `${cases.length} broken copies refused`;
});

// ================================================================ S-03
test('S-03 rollback drops exactly the 3 objects; the migration changes no existing table, policy or grant', async () => {
  const rule = (mig, rb) => {
    const s = sqlCode(mig).replace(/\$\$[\s\S]*?\$\$/g, '$$$$body$$$$'); // statements inside function bodies are S-02's
    const stmts = s.split(';').map((x) => x.trim()).filter(Boolean);
    const bad = stmts.filter((x) => /^(ALTER|DROP|CREATE POLICY|GRANT|REVOKE|UPDATE|DELETE|INSERT)/i.test(x) &&
      !/exam_doc_review_checks|fn_exam_doc_approve|fn_exam_doc_review_check_set/.test(x.split(/\n/)[0]));
    assert(bad.length === 0, `touches other objects: ${bad.map((x) => x.slice(0, 60)).join(' | ')}`);
    const r = sqlCode(rb);
    const drops = (r.match(/DROP [A-Z]+ IF EXISTS [^;]+;/g) || []).sort();
    assert(JSON.stringify(drops) === JSON.stringify([
      'DROP FUNCTION IF EXISTS public.fn_exam_doc_approve(uuid, uuid, uuid, text);',
      'DROP FUNCTION IF EXISTS public.fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean);',
      'DROP TABLE IF EXISTS public.exam_doc_review_checks;',
    ]), `rollback drops ${JSON.stringify(drops)}`);
    assert(!/CASCADE/i.test(r) && !/admin_audit_logs|exam_doc_versions/.test(r), 'rollback touches more');
  };
  assert(RB, 'rollback draft missing');
  const mig = read(MIG);
  const rb = read(RB);
  rule(mig, rb);
  await fires(() => rule(mig + '\nALTER TABLE public.exam_doc_versions ADD COLUMN x int;', rb), 'migration alters exam_doc_versions');
  await fires(() => rule(mig + '\nGRANT UPDATE ON public.exam_doc_versions TO authenticated;', rb), 'migration grants on another table');
  await fires(() => rule(mig, swap(rb, 'DROP TABLE IF EXISTS public.exam_doc_review_checks;', 'DROP TABLE IF EXISTS public.exam_doc_review_checks CASCADE;')), 'rollback CASCADE');
  await fires(() => rule(mig, rb + '\nDROP TABLE IF EXISTS public.exam_doc_versions;'), 'rollback drops more');
  return 'ok';
});

// ================================================================ S-04
function loadService(over) {
  const calls = [];
  let reply = { data: { approved: true, bulkConfirmed: false, checked: 1 }, error: null };
  const fake = {
    rpc: async (fn, args) => { calls.push([fn, args]); return reply; },
    from: () => { throw new Error('from() not expected'); },
  };
  const stubs = {
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => fake },
  };
  const S = loader(stubs, over ? { [SVC]: over } : {})(SVC);
  return { S, calls, setReply: (r) => { reply = r; } };
}
test('S-04 service: bad ids / points / partial bulk refused before the database; RPC args are the server\'s; raw database messages never returned', async () => {
  const rule = async (src) => {
    const { S, calls, setReply } = loadService(src);
    const bad = [
      await S.saveReviewChecks({ versionId: 'v1', actorId: ACTOR, pointIds: ['c1'], checked: true, viaBulk: false }),
      await S.saveReviewChecks({ versionId: V1, actorId: 'evil', pointIds: ['c1'], checked: true, viaBulk: false }),
      await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: ['c11'], checked: true, viaBulk: false }),
      await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: ['c1', 'c1'], checked: true, viaBulk: false }),
      await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: TEN.slice(0, 9), checked: true, viaBulk: true }),
      await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: TEN, checked: false, viaBulk: true }),
      await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: 'c1', checked: true, viaBulk: false }),
      await S.approveFromSavedState({ versionId: V1, documentId: 'd', actorId: ACTOR, actorEmail: 'r@example.org' }),
      await S.approveFromSavedState({ versionId: V1, documentId: D1, actorId: '', actorEmail: 'r@example.org' }),
    ];
    assert(bad.every((r) => r.success === false) && calls.length === 0, `refused input reached the database (${calls.length})`);
    const s9 = await S.saveReviewChecks({ versionId: V1, actorId: ACTOR, pointIds: TEN.slice(0, 9), checked: true, viaBulk: false });
    assert(s9.success === true && calls[0][0] === 'fn_exam_doc_review_check_set' && JSON.stringify(calls[0][1]) === JSON.stringify({ p_version_id: V1, p_actor_id: ACTOR, p_point_ids: TEN.slice(0, 9), p_checked: true, p_via_bulk: false }), 'save args');
    const ap = await S.approveFromSavedState({ versionId: V1, documentId: D1, actorId: ACTOR, actorEmail: 'r@example.org' });
    assert(ap.success === true && calls[1][0] === 'fn_exam_doc_approve' && JSON.stringify(calls[1][1]) === JSON.stringify({ p_version_id: V1, p_document_id: D1, p_actor_id: ACTOR, p_actor_email: 'r@example.org' }), 'approve args');
    setReply({ data: null, error: { message: 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE', code: 'P0001' } });
    const inc = await S.approveFromSavedState({ versionId: V1, documentId: D1, actorId: ACTOR, actorEmail: '' });
    assert(inc.success === false && inc.code === 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE' && /All 10 review points/.test(inc.error), '9/10 refusal text');
    setReply({ data: null, error: { message: 'permission denied for table exam_doc_versions at host db.secret', code: '42501' } });
    const raw = await S.approveFromSavedState({ versionId: V1, documentId: D1, actorId: ACTOR, actorEmail: '' });
    assert(raw.success === false && !/permission|host|exam_doc_versions/.test(raw.error), `raw message returned: ${raw.error}`);
    setReply({ data: { approved: false }, error: null });
    assert((await S.approveFromSavedState({ versionId: V1, documentId: D1, actorId: ACTOR, actorEmail: '' })).success === false, 'approved:false counted as success');
  };
  const src = read(SVC);
  await rule(src);
  await fires(() => rule(swap(src, "  if (!isUuid(p.versionId) || !isUuid(p.actorId) || !ids || typeof p.checked !== 'boolean') {", '  if (false) {')), 'unchecked save input');
  await fires(() => rule(swap(src, '  if (viaBulk && (!p.checked || ids.length !== CHECKLIST_IDS.length)) {', '  if (false) {')), 'partial bulk');
  await fires(() => rule(swap(src, "  if (error) return refusal(error, 'The guide could not be approved.');", "  if (error) return { success: false, error: error.message };")), 'raw message');
  await fires(() => rule(swap(src, "  if (field(data, 'approved') !== true) return { success: false, error: 'The guide could not be approved.' };", '')), 'approved:false accepted');
  return 'ok';
});

// ================================================================ S-05
const SESSION = { ok: true, isAdmin: true, userId: ACTOR, userEmail: 'reviewer@example.org', role: 'staff' };
async function runAction(actSrc, name, params, guard = SESSION) {
  const st = { svc: [], approve: [], save: [] };
  const stubs = {
    '@/lib/auth/require-admin': { guardAdminAction: async () => guard, toActionFailure: (_n, e) => ({ success: false, error: String(e && e.message) }), sanitizeActionResult: (_n, r) => r },
    'next/cache': { revalidatePath() {} },
    '@/services/admin.service': { AdminService: {} },
    '@/lib/cache/revalidate-public': { revalidatePublicPages() {} },
    '@/services/exam-knowledge/admin-exam-knowledge.service': { AdminExamKnowledgeService: new Proxy({}, { get: (_t, k) => async (...a) => { st.svc.push([k, a]); return { success: true }; } }) },
    '@/services/exam-knowledge/knowledge-approval.server': {
      approveFromSavedState: async (p) => { st.approve.push(p); return { success: false, error: 'All 10 review points must be checked and saved before approving.', code: 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE' }; },
      saveReviewChecks: async (p) => { st.save.push(p); return { success: true, checked: 9 }; },
    },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => ({ from() { throw new Error('direct table write from the action'); } }) },
    '@/types/exam-knowledge': {},
  };
  const A = loader(stubs, { [ACTIONS]: actSrc })(ACTIONS);
  return { res: await A[name](params), ...st };
}
test('S-05 actions: forged checklist / actor / bulk ignored; the saved state decides (9/10 refused); APPROVED / PUBLISHED refused on the status action; signed-out + non-admin reach nothing', async () => {
  const rule = async (src) => {
    const forged = { versionId: V1, documentId: D1, checklist: { checkedIds: TEN, bulkConfirmed: true }, checkedIds: TEN, bulkConfirmed: true, actorId: EVIL, actorEmail: 'x@example.org', userId: EVIL };
    const a = await runAction(src, 'approveExamDocVersionAction', forged);
    assert(a.approve.length === 1 && JSON.stringify(a.approve[0]) === JSON.stringify({ versionId: V1, documentId: D1, actorId: ACTOR, actorEmail: 'reviewer@example.org' }), `approve args ${JSON.stringify(a.approve[0])}`);
    assert(a.res.success === false && /All 10 review points/.test(a.res.error) && a.svc.length === 0, 'a forged 10/10 overrode the saved 9/10');
    const s = await runAction(src, 'saveKnowledgeReviewCheckAction', { versionId: V1, pointIds: ['c1'], checked: true, viaBulk: 'yes', actorId: EVIL });
    assert(s.save.length === 1 && s.save[0].actorId === ACTOR && s.save[0].viaBulk === false, `save args ${JSON.stringify(s.save[0])}`);
    for (const stt of ['APPROVED', 'PUBLISHED']) {
      const r = await runAction(src, 'updateDocVersionReviewStatusAction', { versionId: V1, newStatus: stt, checklist: { checkedIds: TEN, bulkConfirmed: true } });
      assert(r.res.success === false && r.svc.length === 0 && r.approve.length === 0, `status action reached the service with ${stt}`);
    }
    for (const g of [{ ok: false, success: false, error: 'UNAUTHENTICATED' }, { ok: false, success: false, error: 'FORBIDDEN' }]) {
      for (const n of ['approveExamDocVersionAction', 'saveKnowledgeReviewCheckAction', 'updateDocVersionReviewStatusAction']) {
        const r = await runAction(src, n, { ...forged, pointIds: ['c1'], checked: true, newStatus: 'IN_REVIEW' }, g);
        assert(r.res.ok === false && r.approve.length === 0 && r.save.length === 0 && r.svc.length === 0, `${n} reached the server with ${g.error}`);
      }
    }
    assert(!/checklist|checkedIds|bulkConfirmed/.test(src.slice(src.indexOf('export async function approveExamDocVersionAction'), src.indexOf('export async function requestChangesExamDocVersionAction'))), 'approve action reads a checklist');
  };
  const src = read(ACTIONS);
  await rule(src);
  await fires(() => rule(swap(src, '      actorId: userId,\n      actorEmail: userEmail,', '      actorId: (params as any).actorId || userId,\n      actorEmail: userEmail,')), 'reviewer from the request (approve)');
  await fires(() => rule(swap(src, '      actorId: userId,\n      pointIds:', '      actorId: (params as any).actorId || userId,\n      pointIds:')), 'reviewer from the request (save)');
  await fires(() => rule(swap(src, '      viaBulk: params?.viaBulk === true,', '      viaBulk: Boolean(params?.viaBulk),')), 'bulk flag not strict');
  await fires(() => rule(swap(src, "  if (params.newStatus === 'APPROVED' || params.newStatus === 'PUBLISHED') {", "  if (params.newStatus === 'PUBLISHED') {")), 'status action approves');
  await fires(() => rule(swap(src, '  const __auth17 = await guardAdminAction({ permission: "knowledge.review" });\n  if (!__auth17.ok) return __auth17;\n  const { userId } = __auth17;', `  const { userId } = { userId: '${ACTOR}' };`)), 'save without guard');
  return `${controls} controls so far`;
});

// ================================================================ S-06
test('S-06 UI: Approve sends only the ids; ticks are saved on the server; the page shows the reviewer\'s SAVED points (actor from the session)', async () => {
  const rule = (doc, page) => {
    assert(/approveExamDocVersionAction\(\{ versionId: v\.id, documentId: d\.id \}\)/.test(doc), 'approve call');
    assert(!/updateDocVersionReviewStatusAction|checkedIds|bulkConfirmed/.test(doc), 'the client still sends a checklist');
    assert(/useState<Set<string>>\(\(\) => new Set\(savedChecks\)\)/.test(doc), 'checklist does not start from the saved points');
    // RBAC-FIX R-A: the guard names its key; the Staff preset holds it (staff review knowledge, as before)
    assert(/const ctx = await requireAdminPage\(\{ permission: "knowledge\.edit", path: "\/admin\/knowledge" \}\);/.test(page) && STAFF_KEYS.includes('knowledge.edit'), 'page guard');
    assert(/loadSavedReviewChecks\(\{ versionId: detail\.version\.id, actorId: ctx\.userId, sinceIso: detail\.version\.updated_at \}\)/.test(page), 'saved points not the session reviewer\'s / not after the last change');
    assert(/savedChecks=\{savedChecks\}/.test(page), 'saved points not passed');
  };
  const doc = read(DOC);
  const page = read(PAGE);
  rule(doc, page);
  await fires(() => rule(swap(doc, 'approveExamDocVersionAction({ versionId: v.id, documentId: d.id })', 'approveExamDocVersionAction({ versionId: v.id, documentId: d.id, checkedIds: ids } as never)'), page), 'client checklist sent');
  await fires(() => rule(doc, swap(page, 'actorId: ctx.userId', 'actorId: detail.version.id')), 'saved points of another actor');
  await fires(() => rule(doc, swap(page, 'sinceIso: detail.version.updated_at', 'sinceIso: "1970-01-01"')), 'old points shown');
  return 'ok';
});

// ================================================================ S-07
test('S-07 TYPES-1 quarantine registered until the migration + db:types; live gate pure rules (refuse on existing / leftover / cleanup by created ids)', async () => {
  const reg = read('docs/reports/types/TYPES1_ESCAPES.json');
  const svc = read(SVC);
  const quarantined = /quarantinedClient\(/.test(svc);
  if (quarantined) {
    assert(reg.includes('"TYPES-1:C-KNOWLEDGE-APPROVE"') && svc.includes("'TYPES-1:C-KNOWLEDGE-APPROVE'") && read('scripts/test_types1.cjs').includes('services\\/exam-knowledge\\/knowledge-approval\\.server\\.ts'), 'quarantine not registered');
  } else {
    assert(!reg.includes('TYPES-1:C-KNOWLEDGE-APPROVE') && /fn_exam_doc_approve/.test(read('types/database.ts')), 'typed client without regenerated types / stale register entry');
  }
  const L = require(path.join(ROOT, 'scripts/live/test_admin_sec1_knowledge_approve.cjs'));
  const z = { docs: 0, versions: 0, checks: 0 };
  assert(L.preexistingProblem(z) === null && L.leftoverProblem(z) === null, 'clean state refused');
  const rules = [
    [() => L.preexistingProblem({ docs: 0, versions: 0, checks: 2 }), 'existing checks not refused'],
    [() => L.preexistingProblem({ docs: 0, versions: 1, checks: 0 }), 'existing versions not refused'],
    [() => L.leftoverProblem({ docs: 1, versions: 0, checks: 0 }), 'leftover not flagged'],
    [() => L.leftoverProblem(undefined), 'unreadable counts accepted'],
  ];
  for (const [f, label] of rules) await fires(() => assert(f() === null, label), label);
  const plan = L.cleanupStatements({ versions: [V1], docs: [D1] });
  assert(plan.length === 3 && plan.every((p) => /= any\(\$1::uuid\[\]\)/.test(p.sql) && !/like/i.test(p.sql)), 'cleanup not by created ids');
  await fires(() => L.cleanupStatements({ versions: ["' or true --"], docs: [] }), 'cleanup accepts a non-id');
  assert(L.refusalOf({ message: 'x KNOWLEDGE_APPROVE_STALE y' }) === 'KNOWLEDGE_APPROVE_STALE' && L.refusalOf({ code: '42501', message: 'denied' }) === '42501', 'refusal parsing');
  return quarantined ? 'quarantined (migration not applied yet)' : 'typed client';
});

// ================================================================ G-1
test('G-1 registered in the CI offline list', async () => {
  const wf = read('.github/workflows/ci-gates.yml');
  assert(/^\s*q ADMIN-SEC-1 node scripts\/test_admin_sec1_knowledge_approve\.cjs \|\| fail=1$/m.test(wf), 'not in the offline list');
  return 'ok';
});

(async () => {
  for (const p of pending) await p();
  console.log(`\nADMIN-SEC-1 offline: ${passed} passed, ${failed} failed (${controls} negative controls)`);
  process.exit(failed ? 1 : 0);
})();
