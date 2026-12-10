#!/usr/bin/env node
/**
 * SEC-HARDEN-167 (migration 167 SECURITY-HARDENING; owner decisions 1-5, 2026-12-10) — OFFLINE gate: no database, no
 * network, no secrets. Reads the migration, the rollback and the app code; every rule carries a negative control (a
 * mutated copy that must FAIL).
 *   M-1  the migration: header conventions (no BEGIN / COMMIT, DO $pre$ + DO $proof$), the 6 replaced definitions'
 *        md5(prosrc) (computed from the file) = the after-pins in $proof$; the rollback's restored definitions = the
 *        before-pins in $pre$; signatures, SECURITY DEFINER and search_path unchanged (rollback block vs migration block)
 *   M-2  the predicates: fn_question_student_visible = active exam AND non-internal topic; both battle pools filter and
 *        an internal topic is refused; Memory Lock add + answer: visible → NOT_FOUND, encountered → NOT_ENCOUNTERED, after
 *        fn_answer_blocked and before the key is read; practice: visible before the key; Hindi count filtered;
 *        fn_mock_test_published: template active + slug NOT LIKE 'qa-fixture-run-%'
 *   M-3  grants / policies / flag: the 3 helpers INVOKER (no SECURITY DEFINER), revoked from PUBLIC / anon / authenticated,
 *        service_role only (no new SECURITY DEFINER → SECDEF allow-list unchanged); anon SELECT revoked on questions /
 *        question_sources / exam_question_mappings (authenticated NOT revoked); the node + topics policies hide internal
 *        nodes; the flag is set in raw_app_meta_data (never user_metadata) for exactly the 4 QA e-mails + 1 audit row
 *   M-4  the rollback: ROLLBACK-CHAIN header; drops the helpers; re-grants anon; restores both policies; removes the flag
 *        with an audit row
 *   G-1  item 4 guard (lib/qa/fixture-mock-access.ts), run for real (transpiled): app_metadata.qa_fixture_access === true
 *        only (user_metadata, a QA e-mail, the string "true" → no access); isFixtureMock = inactive template OR the
 *        qa-fixture-run- slug; the viewer is read with auth.getUser() (never getSession); no e-mail test anywhere in it
 *   G-2  the guard is wired: mock detail (getMockTestInstructions), start / resume (startOrResumeAttempt) and the
 *        leaderboard (getTestLeaderboard) refuse a fixture mock through it, after reading the template's is_active
 *        Negative controls: the guard removed from a call site; an e-mail-domain test substituted; the flag inverted
 *   R-1  item 5: no anon-reachable reader of public.questions — no public (createPublicServerSupabaseClient) / browser
 *        client / 'use client' file reads questions (direct or embedded); session reads of questions only in the
 *        staff-only files listed below. Negative control: a planted public read is flagged
 *   R-2  item 5: every non-admin read of a student's own user_* rows that embeds canonical_taxonomy_nodes / topics fills
 *        the hidden internal names (lib/taxonomy/hidden-node-names.server.ts) or is listed with its reason; Memory Lock
 *        fills its topic names and serves only fn_memory_lock_servable_ids. Negative control: a planted embed
 * Run: node scripts/test_security_hardening_167.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const { scanPaths } = require(path.join(ROOT, 'scripts/fixtures/pay1_146_statements.cjs'));

const MIG = read('supabase/migrations/20261210000167_security_hardening.sql');
const RB = read('docs/database/rollback/167_rollback.sql');
const SIGS = {
  battle: ['public.fn_find_or_create_battle_room(uuid,boolean,text)', 'CREATE OR REPLACE FUNCTION public.fn_find_or_create_battle_room('],
  mlAdd: ['public.fn_memory_lock_add(uuid)', 'CREATE OR REPLACE FUNCTION public.fn_memory_lock_add('],
  mlAnswer: ['public.fn_memory_lock_answer(uuid,text,integer,uuid)', 'CREATE OR REPLACE FUNCTION public.fn_memory_lock_answer('],
  practice: ['public.fn_check_practice_answer(uuid,text,integer,uuid,text)', 'CREATE OR REPLACE FUNCTION public.fn_check_practice_answer('],
  hindi: ['public.fn_public_hindi_question_count()', 'CREATE OR REPLACE FUNCTION public.fn_public_hindi_question_count('],
  published: ['public.fn_mock_test_published(uuid)', 'CREATE OR REPLACE FUNCTION public.fn_mock_test_published('],
};
const QA_EMAILS = ['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test', 'qa-flags@courage-library.test'];

let failed = 0;
let passed = 0;
const chk = (name, cond, info) => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 500)}`);
};
/** a rule (src → problems[]) passes on the real input and FAILS on every mutant */
const withControls = (name, rule, real, mutants) => {
  const p = rule(real);
  chk(name, p.length === 0, p.join(' | '));
  for (const [label, mutated] of mutants) {
    const m = typeof mutated === 'function' ? mutated(real) : mutated;
    const changed = JSON.stringify(m) !== JSON.stringify(real);
    chk(`  NC ${name.split(' ')[0]}: ${label} → FAILS`, changed && rule(m).length > 0, changed ? 'the rule still passes' : 'the mutation changed nothing');
  }
};
const sub = (a, b) => (s) => {
  if (!s.includes(a)) return s; // "changed nothing" is reported by withControls
  return s.split(a).join(b);
};

// ------------------------------------------------------------------ SQL helpers
/** the function block that starts at `head` (to the end of its dollar-quoted body + ';') */
const blockOf = (sql, head) => {
  const i = sql.indexOf(head);
  if (i < 0) return null;
  const m = /\bAS (\$[a-z_]*\$)/.exec(sql.slice(i));
  if (!m) return null;
  const tag = m[1];
  const bodyStart = i + m.index + m[0].length;
  const end = sql.indexOf(tag, bodyStart);
  return { text: sql.slice(i, end + tag.length + 1), prosrc: sql.slice(bodyStart, end), header: sql.slice(i, i + m.index) };
};
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const pinsIn = (block) => {
  const out = {};
  for (const [k, [sig]] of Object.entries(SIGS)) {
    const m = block.match(new RegExp(`'${sig.replace(/[()[\].]/g, '\\$&')}'::regprocedure\\)\\) <> '([0-9a-f]{32})'`));
    out[k] = m && m[1];
  }
  return out;
};
const sliceBetween = (s, a, b) => {
  const i = s.indexOf(a);
  const j = s.indexOf(b, i + a.length);
  return i < 0 || j < 0 ? '' : s.slice(i, j);
};

// ------------------------------------------------------------------ M-1
const m1 = ({ mig, rb }) => {
  const p = [];
  const top = mig.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/g, ''); // dollar-quoted bodies out
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(top)) p.push('a top-level BEGIN / COMMIT');
  if (!/DO \$pre\$/.test(mig) || !/DO \$proof\$/.test(mig)) p.push('DO $pre$ / DO $proof$ missing');
  const before = pinsIn(sliceBetween(mig, 'DO $pre$', '$pre$;'));
  const after = pinsIn(mig.slice(mig.indexOf('DO $proof$')));
  for (const [k, [, head]] of Object.entries(SIGS)) {
    const nb = blockOf(mig, head);
    const ob = blockOf(rb, head);
    if (!nb || !ob) { p.push(`${k}: block missing`); continue; }
    if (md5(nb.prosrc) !== after[k]) p.push(`${k}: md5(prosrc) ${md5(nb.prosrc)} ≠ after-pin ${after[k]}`);
    if (md5(ob.prosrc) !== before[k]) p.push(`${k}: rollback md5(prosrc) ${md5(ob.prosrc)} ≠ before-pin ${before[k]}`);
    const norm = (h) => h.replace(/\s+/g, ' ').trim();
    if (norm(nb.header) !== norm(ob.header)) p.push(`${k}: header (signature / class / search_path) differs from the restored one`);
  }
  return p;
};
withControls('M-1 migration conventions; md5(prosrc) = the after-pins; the rollback restores the before-pins; headers unchanged', m1, { mig: MIG, rb: RB }, [
  ['a pool filter dropped from the migration (after-pin no longer matches)', (x) => ({ ...x, mig: x.mig.replace('          AND public.fn_question_student_visible(questions.id) -- SECURITY-HARDENING (167): active exam, non-internal topic\n', '') })],
  ['the rollback restores an edited Hindi count', (x) => ({ ...x, rb: x.rb.replace("WHERE qv.language = 'hi'", "WHERE qv.language IN ('hi')") })],
  ['SECURITY DEFINER dropped from a replaced function', (x) => ({ ...x, mig: x.mig.replace(/(CREATE OR REPLACE FUNCTION public\.fn_memory_lock_add\([\s\S]*?) SECURITY DEFINER/, '$1') })],
  ['a BEGIN added', (x) => ({ ...x, mig: `BEGIN;\n${x.mig}` })],
]);

// ------------------------------------------------------------------ M-2
const m2 = (mig) => {
  const p = [];
  const vis = blockOf(mig, 'CREATE FUNCTION public.fn_question_student_visible(');
  if (!vis || !/JOIN public\.exams e ON e\.id = q\.exam_id/.test(vis.prosrc) || !/AND e\.is_active = true/.test(vis.prosrc)
    || !/JOIN public\.canonical_taxonomy_nodes n ON n\.id = q\.canonical_topic_id/.test(vis.prosrc) || !/AND n\.is_internal = false/.test(vis.prosrc)) p.push('fn_question_student_visible: not "active exam AND non-internal topic"');
  const enc = blockOf(mig, 'CREATE FUNCTION public.fn_question_encountered(');
  if (!enc || !/pa\.user_id = p_uid AND pa\.question_id = p_question_id/.test(enc.prosrc) || !/ta\.user_id = p_uid AND qv\.question_id = p_question_id/.test(enc.prosrc) || /\bOR true\b|SELECT true/.test(enc.prosrc)) p.push('fn_question_encountered: not "own practice answer OR own attempt answer"');
  const bt = blockOf(mig, SIGS.battle[1]);
  if (!bt || (bt.prosrc.match(/AND public\.fn_question_student_visible\(questions\.id\)/g) || []).length !== 2) p.push('battle: both pools must filter');
  if (!bt || !/IF p_topic_id IS NOT NULL AND NOT EXISTS \(SELECT 1 FROM public\.canonical_taxonomy_nodes n WHERE n\.id = p_topic_id AND n\.is_internal = false\) THEN\s+RETURN jsonb_build_object\('success', false, 'error', 'This battle topic is not available'\)/.test(bt.prosrc)
    || bt.prosrc.indexOf('This battle topic is not available') > bt.prosrc.indexOf('FROM public.quiz_battle_rooms')) p.push('battle: an internal topic is not refused before matchmaking');
  for (const k of ['mlAdd', 'mlAnswer']) {
    const b = blockOf(mig, SIGS[k][1]);
    const s = b ? b.prosrc : '';
    const iBlock = s.indexOf('v_block := public.fn_answer_blocked(');
    const iVis = s.search(/IF NOT public\.fn_question_student_visible\(\w+\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'NOT_FOUND'\);/);
    const iEnc = s.search(/IF NOT public\.fn_question_encountered\(v_uid, \w+\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'NOT_ENCOUNTERED'\);/);
    const iKey = k === 'mlAnswer' ? s.indexOf('correct_option_key') : s.indexOf('INSERT INTO public.user_mistake_vault');
    if (!(iBlock >= 0 && iVis > iBlock && iEnc > iVis && iKey > iEnc)) p.push(`${k}: block → visible (NOT_FOUND) → encountered (NOT_ENCOUNTERED) → key / write order broken (${[iBlock, iVis, iEnc, iKey]})`);
  }
  const pr = blockOf(mig, SIGS.practice[1]);
  const ps = pr ? pr.prosrc : '';
  const pVis = ps.search(/IF NOT public\.fn_question_student_visible\(v_qid\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'NOT_FOUND'\);/);
  if (!(pVis > ps.indexOf('v_block := public.fn_answer_blocked(') && pVis < ps.indexOf('correct_option_key'))) p.push('practice: visibility not checked between the block check and the key read');
  const hi = blockOf(mig, SIGS.hindi[1]);
  if (!hi || !/AND public\.fn_question_student_visible\(q\.id\)/.test(hi.prosrc)) p.push('hindi: not filtered');
  const pub = blockOf(mig, SIGS.published[1]);
  if (!pub || !/JOIN public\.mock_templates t ON t\.id = mt\.template_id/.test(pub.prosrc) || !/AND t\.is_active = true/.test(pub.prosrc) || !/AND mt\.slug NOT LIKE 'qa-fixture-run-%'/.test(pub.prosrc) || !/mt\.status = 'published'/.test(pub.prosrc)) p.push('fn_mock_test_published: not "published AND template active AND not a qa-fixture-run- slug"');
  return p;
};
withControls('M-2 predicates: visible / encountered helpers; battle pools + internal-topic refusal; Memory Lock order; practice before the key; Hindi; fn_mock_test_published', m2, MIG, [
  ['the internal filter removed from the helper', sub('           AND n.is_internal = false\n', '')],
  ['the encounter rule made always-true', sub('SELECT p_uid IS NOT NULL AND p_question_id IS NOT NULL AND (', 'SELECT true OR (')],
  ['the internal-topic refusal removed from the battle function', sub("n.id = p_topic_id AND n.is_internal = false", 'n.id = p_topic_id')],
  ['NOT_ENCOUNTERED changed to a success code', sub("'code', 'NOT_ENCOUNTERED'", "'code', 'ALREADY_ADDED'")],
  ['the slug rule removed from fn_mock_test_published', sub("\n                      AND mt.slug NOT LIKE 'qa-fixture-run-%'", '')],
  ['the template rule removed from fn_mock_test_published', sub('\n                      AND t.is_active = true', '')],
]);

// ------------------------------------------------------------------ M-3
const HELPERS = ['fn_question_student_visible(uuid)', 'fn_question_encountered(uuid, uuid)', 'fn_memory_lock_servable_ids(uuid, uuid[])'];
const m3 = (withComments) => {
  const p = [];
  const mig = withComments.replace(/--[^\n]*/g, ''); // SQL comments out (the header prose names the rules)
  for (const h of HELPERS) {
    const name = h.slice(0, h.indexOf('('));
    const b = blockOf(mig, `CREATE FUNCTION public.${name}(`);
    if (!b || /SECURITY DEFINER/.test(b.header) || !/SET search_path = ''/.test(b.header)) p.push(`${name}: not INVOKER with search_path ''`);
    if (!mig.includes(`REVOKE ALL ON FUNCTION public.${h} FROM PUBLIC, anon, authenticated;`)) p.push(`${name}: not revoked from PUBLIC / anon / authenticated`);
    if (!mig.includes(`GRANT EXECUTE ON FUNCTION public.${h} TO service_role;`)) p.push(`${name}: no service_role grant`);
    if (new RegExp(`GRANT [^;]*ON FUNCTION public\\.${name}\\([^;]*TO [^;]*(anon|authenticated|PUBLIC)`).test(mig)) p.push(`${name}: granted to a client role`);
  }
  const defHeads = [...mig.matchAll(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\bAS \$/g)].map((m) => m[0]);
  if (defHeads.filter((h) => /SECURITY DEFINER/.test(h)).length !== 6 || defHeads.some((h) => /SECURITY DEFINER/.test(h) && !/^CREATE OR REPLACE/.test(h))) p.push('a SECURITY DEFINER beyond the 6 replaced functions (SECDEF allow-list would change)');
  for (const t of ['questions', 'question_sources', 'exam_question_mappings']) if (!mig.includes(`REVOKE SELECT ON public.${t} FROM anon;`)) p.push(`anon SELECT on ${t} not revoked`);
  if (/REVOKE [^;]*ON (TABLE )?public\.questions FROM [^;]*authenticated/.test(mig)) p.push('authenticated SELECT on questions revoked (staff / Mistake Vault session reads need it)');
  if (!/CREATE POLICY "Public candidates can view active canonical taxonomy nodes" ON public\.canonical_taxonomy_nodes\s+FOR SELECT\s+USING \(is_active = true AND is_internal = false\);/.test(mig)) p.push('node policy does not hide internal nodes');
  if (!/CREATE POLICY "Public read topics" ON public\.topics\s+FOR SELECT\s+USING \(is_active = true AND EXISTS \(SELECT 1 FROM public\.canonical_taxonomy_nodes n WHERE n\.id = topics\.id AND n\.is_internal = false\)\);/.test(mig)) p.push('topics policy does not hide internal topics');
  if (!/CREATE POLICY "topics: admin\/staff read" ON public\.topics\s+FOR SELECT TO authenticated\s+USING \(is_active = true AND public\.fn_jwt_is_admin_or_staff\(\)\);/.test(mig)) p.push('staff topics policy missing');
  const flag = sliceBetween(mig, 'DO $qa_flag$', '$qa_flag$;');
  const emails = (flag.match(/ARRAY\[([^\]]+)\]/) || [, ''])[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).sort();
  if (JSON.stringify(emails) !== JSON.stringify([...QA_EMAILS].sort())) p.push(`flag: not exactly the 4 QA e-mails (${emails})`);
  if (!/SET raw_app_meta_data = coalesce\(raw_app_meta_data, '\{\}'::jsonb\) \|\| jsonb_build_object\('qa_fixture_access', true\)\s+WHERE id = ANY \(v_ids\)/.test(flag) || /user_meta_data/.test(flag)) p.push('flag: not raw_app_meta_data by id');
  if ((flag.match(/INSERT INTO public\.admin_audit_logs/g) || []).length !== 1 || !/'QA_FIXTURE_ACCESS_GRANT'/.test(flag)) p.push('flag: not exactly one QA_FIXTURE_ACCESS_GRANT audit row');
  return p;
};
withControls('M-3 helpers INVOKER + service_role only, no new DEFINER; anon revokes (authenticated kept); policies hide internal nodes; flag in app_metadata for the 4 QA ids + 1 audit row', m3, MIG, [
  ['a helper granted to authenticated', (s) => s.replace('GRANT EXECUTE ON FUNCTION public.fn_question_student_visible(uuid) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_question_student_visible(uuid) TO service_role, authenticated;')],
  ['the anon revoke on questions dropped', sub('REVOKE SELECT ON public.questions FROM anon;\n', '')],
  ['the internal rule dropped from the node policy', sub('USING (is_active = true AND is_internal = false);', 'USING (is_active = true);')],
  ['the flag written to user_metadata', sub('SET raw_app_meta_data = coalesce(raw_app_meta_data', 'SET raw_user_meta_data = coalesce(raw_app_meta_data')],
  ['a 5th e-mail in the flag list', sub("'qa-flags@courage-library.test']", "'qa-flags@courage-library.test', 'someone@courage-library.test']")],
]);

// ------------------------------------------------------------------ M-4
const m4 = (rb) => {
  const p = [];
  if (!/ROLLBACK-CHAIN: run first: none/.test(rb)) p.push('no ROLLBACK-CHAIN header');
  for (const h of HELPERS) if (!new RegExp(`DROP FUNCTION (IF EXISTS )?public\\.${h.slice(0, h.indexOf('(')).replace(/_/g, '_')}\\(`).test(rb)) p.push(`helper ${h} not dropped`);
  for (const t of ['questions', 'question_sources', 'exam_question_mappings']) if (!rb.includes(`GRANT SELECT ON public.${t} TO anon;`)) p.push(`anon SELECT on ${t} not re-granted`);
  if (!/CREATE POLICY "Public candidates can view active canonical taxonomy nodes"\s+ON public\.canonical_taxonomy_nodes\s+FOR SELECT\s+USING \(is_active = true\);/.test(rb)) p.push('node policy not restored');
  if (!/CREATE POLICY "Public read topics" ON public\.topics\s+FOR SELECT\s+USING \(is_active = true\);/.test(rb)) p.push('topics policy not restored');
  if (!/DROP POLICY "topics: admin\/staff read" ON public\.topics;/.test(rb)) p.push('staff topics policy not dropped');
  if (!/raw_app_meta_data - 'qa_fixture_access'/.test(rb) || !/'QA_FIXTURE_ACCESS_REVOKE'/.test(rb)) p.push('flag not removed with an audit row');
  return p;
};
withControls('M-4 rollback: chain header; helpers dropped; anon re-granted; policies restored; flag removed + audit row', m4, RB, [
  ['the anon re-grant on questions dropped', sub('GRANT SELECT ON public.questions TO anon;', '')],
  ['the flag removal dropped', sub("raw_app_meta_data - 'qa_fixture_access'", 'raw_app_meta_data')],
]);

// ------------------------------------------------------------------ G-1 the guard, run for real
const GUARD_FILE = 'lib/qa/fixture-mock-access.ts';
const loadGuard = (src, user) => {
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const stubs = {
    'server-only': {},
    '@/lib/qa/fixtures': { QA_RUN_SLUG_PREFIX: 'qa-fixture-run-', QA_EMAIL_DOMAIN: 'courage-library.test', isQaIdentity: (e) => /@courage-library\.test$/i.test(String(e || '')) },
    '@/lib/supabase/server': { createServerSupabaseClient: async () => ({ auth: { getUser: async () => ({ data: { user } }), getSession: async () => ({ data: { session: user ? { user } : null } }) } }) },
  };
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', js)((r) => {
    if (!(r in stubs)) throw new Error(`unexpected import ${r}`);
    return stubs[r];
  }, mod, mod.exports);
  return mod.exports;
};
const g1 = async (src) => {
  const p = [];
  try {
    const G = loadGuard(src, null);
    const U = (app, extra = {}) => ({ id: 'u1', email: 'x@gmail.com', app_metadata: app, user_metadata: {}, ...extra });
    if (G.hasQaFixtureAccess(U({ qa_fixture_access: true })) !== true) p.push('flag true → no access');
    if (G.hasQaFixtureAccess(U({})) !== false) p.push('no flag → access');
    if (G.hasQaFixtureAccess(U({ qa_fixture_access: 'true' })) !== false) p.push('the string "true" → access');
    if (G.hasQaFixtureAccess({ ...U({}), user_metadata: { qa_fixture_access: true } }) !== false) p.push('user_metadata → access (a user can write user_metadata)');
    if (G.hasQaFixtureAccess(U({}, { email: 'qa-student@courage-library.test' })) !== false) p.push('a QA e-mail without the flag → access');
    if (G.hasQaFixtureAccess(null) !== false) p.push('no user → access');
    if (G.isFixtureMock({ slug: 'ssc-cgl-mock-1', templateActive: true }) !== false) p.push('a real mock is a fixture');
    if (G.isFixtureMock({ slug: 'qa-fixture-run-x-mock', templateActive: true }) !== true) p.push('the fixture slug is not a fixture');
    if (G.isFixtureMock({ slug: 'ssc-cgl-mock-1', templateActive: false }) !== true) p.push('an inactive template is not a fixture');
    if (G.isFixtureMock({ slug: 'ssc-cgl-mock-1', templateActive: null }) !== true) p.push('an unknown template state is not a fixture (fail closed)');
    const fixture = { slug: 'qa-fixture-run-x-mock', templateActive: false };
    const real = { slug: 'ssc-cgl-mock-1', templateActive: true };
    const as = (user) => loadGuard(src, user);
    if ((await as(null).fixtureMockRefused(fixture)) !== true) p.push('signed out → fixture not refused');
    if ((await as(U({})).fixtureMockRefused(fixture)) !== true) p.push('a student → fixture not refused');
    if ((await as(U({}, { email: 'qa-student@courage-library.test' })).fixtureMockRefused(fixture)) !== true) p.push('a QA e-mail without the flag → fixture not refused');
    if ((await as(U({ qa_fixture_access: true })).fixtureMockRefused(fixture)) !== false) p.push('a flagged QA identity → fixture refused');
    if ((await as(U({ qa_fixture_access: true })).fixtureMockRefused(fixture, 'someone-else')) !== true) p.push('a flagged viewer opening another user id → not refused');
    if ((await as(null).fixtureMockRefused(real)) !== false) p.push('a real mock refused');
  } catch (e) {
    p.push(`guard did not load: ${e.message}`);
  }
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (/\bemail\b|QA_EMAIL_DOMAIN|isQaIdentity|courage-library\.test/i.test(code)) p.push('the guard code mentions an e-mail / QA domain');
  if (/getSession\s*\(/.test(code) || !/auth\.getUser\(\)/.test(code)) p.push('the viewer is not read with auth.getUser()');
  if (/user_metadata/.test(code)) p.push('the guard reads user_metadata');
  return p;
};

// ------------------------------------------------------------------ G-2 the guard is wired
const SVC_FILE = 'services/assessment.service.ts';
const methodBody = (src, name) => {
  const i = src.search(new RegExp(`static async ${name}\\(`));
  if (i < 0) return '';
  const j = src.slice(i + 1).search(/\n  (?:static |\/\*\*|private |public )/);
  return src.slice(i, j < 0 ? undefined : i + 1 + j);
};
const g2 = (svc) => {
  const p = [];
  if (!/import \{ fixtureMockRefused, hasQaFixtureAccess, isFixtureMock \} from "@\/lib\/qa\/fixture-mock-access";/.test(svc)) p.push('the guard is not imported');
  const ins = methodBody(svc, 'getMockTestInstructions');
  if (!/mock_templates\(is_active, /.test(ins) || !/if \(isFixtureMock\(\{ slug: t\.slug, templateActive: t\.mock_templates\?\.is_active \}\) && !hasQaFixtureAccess\(auth\?\.user\)\) return null;/.test(ins)) p.push('mock detail: no fixture refusal');
  const st = methodBody(svc, 'startOrResumeAttempt');
  const iNull = st.indexOf('if (!mockTestData) return null;');
  const iGuard = st.search(/if \(await fixtureMockRefused\(\{ slug: mockTestData\.slug, templateActive: tpl\?\.is_active \}, resolvedUserId\)\) return null;/);
  if (!/mock_templates\(id, title, test_type, slug, is_active\)/.test(st) || iNull < 0 || iGuard < iNull) p.push('start / resume: no fixture refusal after the mock read');
  const lb = methodBody(svc, 'getTestLeaderboard');
  if (!/select\("id, title, slug, duration_minutes, total_questions, total_marks, mock_templates\(is_active\)"\)/.test(lb) || !/if \(await fixtureMockRefused\(\{ slug: testData\.slug, templateActive: testData\.mock_templates\?\.is_active \}, currentUserId \?\? null\)\) return null;/.test(lb)) p.push('leaderboard: no fixture refusal');
  for (const [n, b] of [['mock detail', ins], ['start', st], ['leaderboard', lb]]) {
    if (/isQaIdentity\(|QA_EMAIL_DOMAIN|endsWith\(["'`]@courage-library/.test(b)) p.push(`${n}: an e-mail test`);
  }
  return p;
};

// ------------------------------------------------------------------ R-1 / R-2 (item 5)
const SCAN_PATHS = ['app', 'lib', 'services', 'components', 'hooks'];
// session (signed-in) reads of public.questions that stay: staff-only surfaces (authenticated keeps SELECT; the revoke is anon)
const SESSION_Q_ALLOWED = {
  'services/admin.service.ts': 'admin / staff question bank (checkIsAdminOrStaff)',
  'services/canonical-curriculum-blueprint.service.ts': 'authoring readiness (admin authoring queue)',
  'services/curriculum-coverage.service.ts': 'coverage matrix (admin authoring queue)',
};
// own-row reads embedding a taxonomy node that need no fill, with the reason
const EMBED_NO_FILL = {
  'services/dashboard.service.ts': 'TYPES-1:B-DSH-MASTERY — the user_topic_mastery select always errors (42703), the list is empty in production',
};
const QEMB = /[\s,"'`(:]questions(![\w]+)?\s*\(/;
const NEMB = /[\s,"'`(:](canonical_taxonomy_nodes|topics)(![\w]+)?\s*\(/;
const isClientFile = (() => {
  const cache = new Map();
  return (f) => {
    if (!cache.has(f)) cache.set(f, fs.existsSync(path.join(ROOT, f)) && /^\s*["']use client["']/.test(read(f)));
    return cache.get(f);
  };
})();
const r1 = (stmts) => {
  const p = [];
  for (const s of stmts) {
    if (s.kind !== 'from' || s.client === 'admin') continue;
    const tail = s.chain.slice(s.chain.indexOf(')'));
    const readsQ = s.name === 'questions' || QEMB.test(tail);
    if (!readsQ) continue;
    const anonClient = /createPublicServerSupabaseClient|createBrowser/.test(s.via) || isClientFile(s.file);
    if (anonClient) p.push(`${s.file}:${s.line} reads questions with an anon-capable client (${s.via.slice(0, 50)})`);
    else if (s.client === 'session' && s.name === 'questions' && !SESSION_Q_ALLOWED[s.file]) p.push(`${s.file}:${s.line} session read of questions outside the staff-only list`);
  }
  return p;
};
const r2 = ({ stmts, src }) => {
  const p = [];
  for (const s of stmts) {
    if (s.kind !== 'from' || s.client === 'admin' || !/^user_/.test(s.name)) continue;
    if (!NEMB.test(s.chain.slice(s.chain.indexOf(')')))) continue;
    if (EMBED_NO_FILL[s.file]) continue;
    const f = src(s.file);
    if (!/from "@\/lib\/taxonomy\/hidden-node-names\.server"/.test(f) || !/fillHiddenTopics\(|nodesByIds\(/.test(f)) p.push(`${s.file}:${s.line} ${s.name} embeds a taxonomy node without filling hidden internal names`);
  }
  const mistake = src('services/mistake.service.ts');
  if ((mistake.match(/await fillHiddenTopics\(/g) || []).length < 4) p.push('services/mistake.service.ts: fewer than 4 fills (summary, list, detail, drill)');
  const ml = src('lib/memory-lock/server.ts');
  if (!/for \(const \[id, n\] of await nodesByIds\(hidden\)\) names\.set\(id, n\.name\);/.test(ml)) p.push('Memory Lock: hidden topic names not filled');
  if (!/rpc\("fn_memory_lock_servable_ids", \{ p_uid: userId, p_question_ids: ids \}\)/.test(ml) || !/if \(error \|\| !Array\.isArray\(data\)\) return \[\];/.test(ml)) p.push('Memory Lock: servable ids not read from fn_memory_lock_servable_ids (fail closed)');
  const page = src('app/(site)/memory-lock/session/page.tsx');
  if (!/const ids = await memoryLockServableIds\(session\.user\.id, /.test(page)) p.push('Memory Lock session page serves ids without the servable filter');
  const hn = src('lib/taxonomy/hidden-node-names.server.ts');
  if (!/^import "server-only";/.test(hn) || !/select\("id, name, slug, root_subject_id"\)\.in\("id", want\)/.test(hn) || !/\.slice\(0, 500\)/.test(hn)) p.push('hidden-node-names: not a server-only read of exactly the given ids (id / name / slug / subject)');
  return p;
};

(async () => {
  const guardSrc = read(GUARD_FILE);
  const g1Real = await g1(guardSrc);
  chk('G-1 the QA flag guard (run for real): app_metadata.qa_fixture_access === true only; fixture = inactive template OR qa-fixture-run- slug; getUser; no e-mail test', g1Real.length === 0, g1Real.join(' | '));
  const guardMutants = [
    ['an e-mail-domain test substituted for the flag', guardSrc.replace('return user?.app_metadata?.[QA_FIXTURE_ACCESS_FLAG] === true;', 'return /@courage-library\\.test$/i.test(String((user as { email?: string } | null | undefined)?.email ?? ""));')],
    ['the flag inverted', guardSrc.replace('=== true;\n}', '!== true;\n}')],
    ['the flag read from user_metadata', guardSrc.replace('user?.app_metadata?.[QA_FIXTURE_ACCESS_FLAG]', '(user as { user_metadata?: Record<string, unknown> } | null | undefined)?.user_metadata?.[QA_FIXTURE_ACCESS_FLAG]')],
    ['getSession instead of getUser', guardSrc.replace('await supabase.auth.getUser()', 'await ' + 'supabase.auth.getSession().then((r) => ({ data: { user: r.data.session?.user ?? null } }))')],
    ['the guard made a no-op', guardSrc.replace('  if (!isFixtureMock(mock)) return false;\n  return !(await viewerHasQaFixtureAccess(expectedUserId));', '  return false;')],
  ];
  for (const [label, m] of guardMutants) {
    const changed = m !== guardSrc;
    chk(`  NC G-1: ${label} → FAILS`, changed && (await g1(m)).length > 0, changed ? 'the rule still passes' : 'the mutation changed nothing');
  }

  withControls('G-2 mock detail / start-resume / leaderboard refuse a fixture mock through the guard (template is_active read; no e-mail test)', g2, read(SVC_FILE), [
    ['the guard removed from start / resume', sub("    if (await fixtureMockRefused({ slug: mockTestData.slug, templateActive: tpl?.is_active }, resolvedUserId)) return null;\n", '')],
    ['the guard removed from the leaderboard', sub("    if (await fixtureMockRefused({ slug: testData.slug, templateActive: testData.mock_templates?.is_active }, currentUserId ?? null)) return null;\n", '')],
    ['an e-mail-domain test substituted on the detail page', sub('&& !hasQaFixtureAccess(auth?.user)) return null;', '&& !isQaIdentity(auth?.user?.email)) return null;')],
    ['the flag inverted on the detail page', sub('&& !hasQaFixtureAccess(auth?.user)) return null;', '&& hasQaFixtureAccess(auth?.user)) return null;')],
  ]);

  const stmts = scanPaths(ROOT, SCAN_PATHS);
  const srcOf = (over = {}) => (f) => (f in over ? over[f] : read(f));
  chk(`R-0 the statement scan covers the app (${stmts.length} statements)`, stmts.length > 500, stmts.length);
  const planted = { file: 'app/(site)/learn/planted.tsx', line: 1, kind: 'from', name: 'questions', op: 'select', client: 'session', via: 'supabase = createPublicServerSupabaseClient()', chain: '.from("questions").select("id")' };
  const plantedEmbed = { file: 'app/(site)/learn/planted.tsx', line: 1, kind: 'from', name: 'question_versions', op: 'select', client: 'session', via: 'supabase = createBrowserClient()', chain: '.from("question_versions").select("id, questions(id)")' };
  const plantedSession = { file: 'services/planted.service.ts', line: 1, kind: 'from', name: 'questions', op: 'select', client: 'session', via: 'supabase = await createServerSupabaseClient()', chain: '.from("questions").select("id")' };
  withControls('R-1 no anon-reachable reader of public.questions; session reads only in the staff-only list', r1, stmts, [
    ['a planted public-client read', [...stmts, planted]],
    ['a planted browser-client embed', [...stmts, plantedEmbed]],
    ['a planted session read outside the list', [...stmts, plantedSession]],
  ]);
    const plantedVault = { file: 'services/planted-vault.service.ts', line: 1, kind: 'from', name: 'user_mistake_vault', op: 'select', client: 'session', via: 'supabase = await createServerSupabaseClient()', chain: '.from("user_mistake_vault").select("id, topics:canonical_taxonomy_nodes!fk(name)")' };
  const r2Input = { stmts, src: srcOf({ 'services/planted-vault.service.ts': 'export {};' }) };
  withControls('R-2 own-row reads that embed a taxonomy node fill the hidden internal names; Memory Lock fills names + serves only servable ids', r2, r2Input, [
    ['a planted own-row embed without a fill', { ...r2Input, stmts: [...stmts, plantedVault] }],
    ['a Mistake Vault fill removed', { ...r2Input, mutated: 'fill', src: srcOf({ 'services/planted-vault.service.ts': '', 'services/mistake.service.ts': read('services/mistake.service.ts').replace('    await fillHiddenTopics(vaultRows, (r) => r.topic_id);\n', '') }) }],
    ['the Memory Lock servable filter removed from the page', { ...r2Input, mutated: 'page', src: srcOf({ 'services/planted-vault.service.ts': '', 'app/(site)/memory-lock/session/page.tsx': read('app/(site)/memory-lock/session/page.tsx').replace('const ids = await memoryLockServableIds(session.user.id, ', 'const ids = (') }) }],
  ]);

  console.log(`\nSEC-HARDEN-167: ${failed === 0 ? `${passed}/${passed} passed` : `FAILURES (${failed} of ${passed + failed})`}`);
  process.exit(failed === 0 ? 0 : 1);
})();
