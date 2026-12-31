#!/usr/bin/env node
/**
 * SEC-HARDEN-167 (migration 167 SECURITY-HARDENING; owner decisions 1-5 + the owner's answers 1-3, 2026-12-10) — OFFLINE
 * gate: no database, no network, no secrets. Reads the migration, the rollback and the app code; every rule carries a
 * negative control (a mutated copy that must FAIL).
 *   M-1  the migration: header conventions (no BEGIN / COMMIT, DO $pre$ + DO $proof$), the 9 replaced definitions'
 *        md5(prosrc) (computed from the file) = the after-pins in $proof$; the rollback's restored definitions = the
 *        before-pins in $pre$; signatures, SECURITY DEFINER and search_path unchanged (rollback block vs migration block)
 *   M-2  the predicates (answers 1 + 2): fn_question_student_visible = active exam AND topic NOT is_qa_fixture (never
 *        is_internal: General Topics stay visible); fn_question_encountered = own practice answer OR in mock_questions of
 *        an own SUBMITTED attempt (status submitted / auto_submitted; never in_progress); both battle pools filter and a
 *        QA fixture topic is refused (not an internal one); Memory Lock add + answer: visible → NOT_FOUND, encountered →
 *        NOT_ENCOUNTERED, after fn_answer_blocked and before the key is read; practice: visible before the key; Hindi
 *        count filtered; fn_mock_test_published: template active + slug NOT LIKE 'qa-fixture-run-%'
 *   M-3  grants / policies / flag: the 4 helpers INVOKER (no SECURITY DEFINER), revoked from PUBLIC / anon / authenticated,
 *        service_role only; the ONLY new SECURITY DEFINER is fn_qa_fixture_purge_questions (+ the 9 replaced in place);
 *        anon SELECT revoked on questions / question_sources / exam_question_mappings (authenticated NOT revoked); the
 *        node + topics policies hide QA FIXTURE nodes only (no is_internal); the access flag is set in raw_app_meta_data
 *        (never user_metadata) for exactly the 3 QA e-mails + 1 audit row
 *   M-4  the rollback: ROLLBACK-CHAIN header; restores the 3 trigger functions; drops the purge function + 4 helpers, the
 *        guard, the check and the column (after the policies); re-grants anon; restores both policies; removes the flag
 *        with an audit row
 *   M-5  the QA fixture flag (answer 1): column boolean NOT NULL DEFAULT false + CHECK (NOT is_qa_fixture OR is_internal);
 *        guard trigger refuses a client session (anon / authenticated) setting or clearing it and a flagged node that is
 *        not an internal TOPIC with a qa-fixture-run- slug + QA_FIXTURE source; set for the 166 slug only (exactly 1 row)
 *   M-6  the purge function (answer 3): DEFINER, search_path '', service_role only; refuses unless every id is purgeable
 *        (archived + QA exam + is_qa_fixture topic, the helper) and no FK reference outside the 5 owned child keys
 *        (catalog-driven) nor a battle room lists it; deletes options → answers → authoring → sources → versions →
 *        questions inside set_config('app.qa_fixture_purge', 'on' … 'off', true); ONE QA_FIXTURE_PURGE audit row
 *   M-7  the 3 delete guards: the exemption is in the DELETE branch only, needs the setting AND re-checks
 *        fn_qa_fixture_question_purgeable for the row's own question, and comes before the QF_IMMUTABLE_VERSION raise
 *   M-8  SECDEF: the purge function allow-listed (B-service, client [], "", pending_migration = 167), the rule line, max
 *        137 / B-service 44; test_secdef_ratchet.cjs and the live SECDEF totals (EXAM-LOGO-1, PUBLISH-CONFIRM) subtract a
 *        pending, not-live entry
 *   M-9  scripts/e2e/_e2e-fixture-mock.cjs: archive → SAVEPOINT → purge → ROLLBACK TO SAVEPOINT on a refusal; no direct
 *        question delete, no forged app.qa_fixture_purge
 *   M-10 the live gate: safe-net first, one withLiveTransaction, key SEC-HARDEN-167, every check of answers 1-3 + NC-1..11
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
  qfVersion: ['public.fn_qf_enforce_question_version_integrity()', 'CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_version_integrity('],
  qfChild: ['public.fn_qf_enforce_question_child_integrity()', 'CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_child_integrity('],
  qfAuthoring: ['public.fn_qf_enforce_authoring_integrity()', 'CREATE OR REPLACE FUNCTION public.fn_qf_enforce_authoring_integrity('],
};
const PURGE_HEAD = 'CREATE FUNCTION public.fn_qa_fixture_purge_questions(';
// the 063 text the rollback restores = the live definitions (LF; version / child match QB-KEY-1 K-9b's live hashes)
const QF063 = read('supabase/migrations/20261012000063_qf1_question_factory_core.sql');
const QA_EMAILS = ['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test'];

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
    if (/^qf/.test(k)) {
      const src = blockOf(QF063, head);
      if (!src || ob.text !== src.text) p.push(`${k}: the rollback does not restore the 063 definition byte-exactly`);
    }
  }
  return p;
};
withControls('M-1 migration conventions; md5(prosrc) = the after-pins; the rollback restores the before-pins; headers unchanged', m1, { mig: MIG, rb: RB }, [
  ['a pool filter dropped from the migration (after-pin no longer matches)', (x) => ({ ...x, mig: x.mig.replace('          AND public.fn_question_student_visible(questions.id) -- SECURITY-HARDENING (167): active exam, not a QA fixture topic\n', '') })],
  ['the purge exemption dropped from the version guard (after-pin no longer matches)', (x) => ({ ...x, mig: x.mig.replace("               AND public.fn_qa_fixture_question_purgeable(OLD.question_id) THEN\n", '               THEN\n') })],
  ['the rollback restores an edited 063 child guard', (x) => ({ ...x, rb: x.rb.replace("RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % rows of a % version cannot be deleted'", "RAISE WARNING 'QF_IMMUTABLE_VERSION: % rows of a % version cannot be deleted'") })],
  ['the rollback restores an edited Hindi count', (x) => ({ ...x, rb: x.rb.replace("WHERE qv.language = 'hi'", "WHERE qv.language IN ('hi')") })],
  ['SECURITY DEFINER dropped from a replaced function', (x) => ({ ...x, mig: x.mig.replace(/(CREATE OR REPLACE FUNCTION public\.fn_memory_lock_add\([\s\S]*?) SECURITY DEFINER/, '$1') })],
  ['a BEGIN added', (x) => ({ ...x, mig: `${['BEG', 'IN'].join('')};\n${x.mig}` })],
]);

// ------------------------------------------------------------------ M-2
const m2 = (mig) => {
  const p = [];
  const vis = blockOf(mig, 'CREATE FUNCTION public.fn_question_student_visible(');
  if (!vis || !/JOIN public\.exams e ON e\.id = q\.exam_id/.test(vis.prosrc) || !/AND e\.is_active = true/.test(vis.prosrc)
    || !/JOIN public\.canonical_taxonomy_nodes n ON n\.id = q\.canonical_topic_id/.test(vis.prosrc) || !/AND n\.is_qa_fixture = false/.test(vis.prosrc)) p.push('fn_question_student_visible: not "active exam AND topic not a QA fixture"');
  if (vis && /is_internal/.test(vis.prosrc)) p.push('fn_question_student_visible: reads is_internal (answer 1: internal General Topics stay visible)');
  const enc = blockOf(mig, 'CREATE FUNCTION public.fn_question_encountered(');
  const es = enc ? enc.prosrc : '';
  if (!/pa\.user_id = p_uid AND pa\.question_id = p_question_id/.test(es)
    || !/FROM public\.test_attempts ta\s+JOIN public\.mock_questions mq ON mq\.mock_test_id = ta\.mock_test_id\s+JOIN public\.question_versions qv ON qv\.id = mq\.question_version_id\s+WHERE ta\.user_id = p_uid AND ta\.status IN \('submitted', 'auto_submitted'\)\s+AND qv\.question_id = p_question_id/.test(es)
    || /\bOR true\b|SELECT true|in_progress|abandoned|invalidated/.test(es)) p.push('fn_question_encountered: not "own practice answer OR in mock_questions of an own SUBMITTED attempt (submitted / auto_submitted)"');
  const bt = blockOf(mig, SIGS.battle[1]);
  if (!bt || (bt.prosrc.match(/AND public\.fn_question_student_visible\(questions\.id\)/g) || []).length !== 2) p.push('battle: both pools must filter');
  if (!bt || !/IF p_topic_id IS NOT NULL AND NOT EXISTS \(SELECT 1 FROM public\.canonical_taxonomy_nodes n WHERE n\.id = p_topic_id AND n\.is_qa_fixture = false\) THEN\s+RETURN jsonb_build_object\('success', false, 'error', 'This battle topic is not available'\)/.test(bt.prosrc)
    || bt.prosrc.indexOf('This battle topic is not available') > bt.prosrc.indexOf('FROM public.quiz_battle_rooms')) p.push('battle: a QA fixture topic is not refused before matchmaking');
  if (bt && /is_internal/.test(bt.prosrc.replace(/--[^\n]*/g, ''))) p.push('battle: refuses on is_internal (answer 1: internal catch-alls stay battle-able)');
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
withControls('M-2 predicates: visible (not QA fixture) / encountered (practice OR submitted attempt) helpers; battle pools + QA-fixture-topic refusal; Memory Lock order; practice before the key; Hindi; fn_mock_test_published', m2, MIG, [
  ['the QA fixture filter removed from the helper', sub('           AND n.is_qa_fixture = false\n    );\n$$;\n\nCREATE FUNCTION public.fn_question_encountered', '    );\n$$;\n\nCREATE FUNCTION public.fn_question_encountered')],
  ['the helper hides ALL internal topics again', sub('           AND e.is_active = true\n           AND n.is_qa_fixture = false\n', '           AND e.is_active = true\n           AND n.is_qa_fixture = false\n           AND n.is_internal = false\n')],
  ['the encounter rule made always-true', sub('SELECT p_uid IS NOT NULL AND p_question_id IS NOT NULL AND (', 'SELECT true OR (')],
  ['an IN-PROGRESS attempt counts as encountered', sub("ta.status IN ('submitted', 'auto_submitted')", "ta.status IN ('submitted', 'auto_submitted', 'in_progress')")],
  ['the attempt status filter dropped (any attempt)', sub("WHERE ta.user_id = p_uid AND ta.status IN ('submitted', 'auto_submitted')\n", 'WHERE ta.user_id = p_uid\n')],
  ['the QA-fixture-topic refusal removed from the battle function', sub("n.id = p_topic_id AND n.is_qa_fixture = false", 'n.id = p_topic_id')],
  ['the battle refusal back on is_internal', sub("n.id = p_topic_id AND n.is_qa_fixture = false", 'n.id = p_topic_id AND n.is_internal = false')],
  ['NOT_ENCOUNTERED changed to a success code', sub("'code', 'NOT_ENCOUNTERED'", "'code', 'ALREADY_ADDED'")],
  ['the slug rule removed from fn_mock_test_published', sub("\n                      AND mt.slug NOT LIKE 'qa-fixture-run-%'", '')],
  ['the template rule removed from fn_mock_test_published', sub('\n                      AND t.is_active = true', '')],
]);

// ------------------------------------------------------------------ M-3
const HELPERS = ['fn_question_student_visible(uuid)', 'fn_question_encountered(uuid, uuid)', 'fn_memory_lock_servable_ids(uuid, uuid[])', 'fn_qa_fixture_question_purgeable(uuid)'];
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
  const secdef = defHeads.filter((h) => /SECURITY DEFINER/.test(h));
  const newSecdef = secdef.filter((h) => !/^CREATE OR REPLACE/.test(h));
  if (secdef.length !== 10 || newSecdef.length !== 1 || !newSecdef[0].startsWith(PURGE_HEAD)) p.push(`SECURITY DEFINER: expected the 9 replaced functions + ONE new (fn_qa_fixture_purge_questions), found ${secdef.length} (${newSecdef.length} new)`);
  for (const t of ['questions', 'question_sources', 'exam_question_mappings']) if (!mig.includes(`REVOKE SELECT ON public.${t} FROM anon;`)) p.push(`anon SELECT on ${t} not revoked`);
  if (/REVOKE [^;]*ON (TABLE )?public\.questions FROM [^;]*authenticated/.test(mig)) p.push('authenticated SELECT on questions revoked (staff / Mistake Vault session reads need it)');
  if (!/CREATE POLICY "Public candidates can view active canonical taxonomy nodes" ON public\.canonical_taxonomy_nodes\s+FOR SELECT\s+USING \(is_active = true AND is_qa_fixture = false\);/.test(mig)) p.push('node policy does not hide QA fixture nodes');
  if (!/CREATE POLICY "Public read topics" ON public\.topics\s+FOR SELECT\s+USING \(is_active = true AND EXISTS \(SELECT 1 FROM public\.canonical_taxonomy_nodes n WHERE n\.id = topics\.id AND n\.is_qa_fixture = false\)\);/.test(mig)) p.push('topics policy does not hide QA fixture topics');
  const pol = mig.slice(mig.indexOf('DROP POLICY "Public candidates can view active canonical taxonomy nodes"'), mig.indexOf('CREATE POLICY "topics: admin/staff read"'));
  if (/is_internal/.test(pol)) p.push('a public taxonomy read policy hides internal nodes (answer 1 / item 5: General Topics stay readable — only QA fixtures are hidden)');
  if (!/CREATE POLICY "topics: admin\/staff read" ON public\.topics\s+FOR SELECT TO authenticated\s+USING \(is_active = true AND public\.fn_jwt_is_admin_or_staff\(\)\);/.test(mig)) p.push('staff topics policy missing');
  const flag = sliceBetween(mig, 'DO $qa_flag$', '$qa_flag$;');
  const emails = (flag.match(/ARRAY\[([^\]]+)\]/) || [, ''])[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).sort();
  if (JSON.stringify(emails) !== JSON.stringify([...QA_EMAILS].sort())) p.push(`flag: not exactly the 3 QA e-mails (${emails})`);
  if (!/SET raw_app_meta_data = coalesce\(raw_app_meta_data, '\{\}'::jsonb\) \|\| jsonb_build_object\('qa_fixture_access', true\)\s+WHERE id = ANY \(v_ids\)/.test(flag) || /user_meta_data/.test(flag)) p.push('flag: not raw_app_meta_data by id');
  if ((flag.match(/INSERT INTO public\.admin_audit_logs/g) || []).length !== 1 || !/'QA_FIXTURE_ACCESS_GRANT'/.test(flag)) p.push('flag: not exactly one QA_FIXTURE_ACCESS_GRANT audit row');
  return p;
};
withControls('M-3 helpers INVOKER + service_role only, ONE new DEFINER (purge); anon revokes (authenticated kept); policies hide QA fixture nodes only; flag in app_metadata for the 3 QA ids + 1 audit row', m3, MIG, [
  ['a helper granted to authenticated', (s) => s.replace('GRANT EXECUTE ON FUNCTION public.fn_question_student_visible(uuid) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_question_student_visible(uuid) TO service_role, authenticated;')],
  ['the purgeable helper made SECURITY DEFINER', sub("CREATE FUNCTION public.fn_qa_fixture_question_purgeable(p_question_id uuid)\nRETURNS boolean\nLANGUAGE sql STABLE SET search_path = ''", "CREATE FUNCTION public.fn_qa_fixture_question_purgeable(p_question_id uuid)\nRETURNS boolean\nLANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''")],
  ['the anon revoke on questions dropped', sub('REVOKE SELECT ON public.questions FROM anon;\n', '')],
  ['the QA fixture rule dropped from the node policy', sub('USING (is_active = true AND is_qa_fixture = false);', 'USING (is_active = true);')],
  ['the node policy hides ALL internal nodes again', sub('USING (is_active = true AND is_qa_fixture = false);', 'USING (is_active = true AND is_internal = false);')],
  ['the topics policy hides ALL internal topics again', sub('n.id = topics.id AND n.is_qa_fixture = false', 'n.id = topics.id AND n.is_qa_fixture = false AND n.is_internal = false')],
  ['the flag written to user_metadata', sub('SET raw_app_meta_data = coalesce(raw_app_meta_data', 'SET raw_user_meta_data = coalesce(raw_app_meta_data')],
  ['a 4th e-mail in the flag list', sub("'qa-admin@courage-library.test']", "'qa-admin@courage-library.test', 'someone@courage-library.test']")],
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
  if (!rb.includes('DROP FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text);')) p.push('the purge function not dropped');
  const iCol = rb.indexOf('ALTER TABLE public.canonical_taxonomy_nodes DROP COLUMN is_qa_fixture;');
  const iChk = rb.indexOf('ALTER TABLE public.canonical_taxonomy_nodes DROP CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check;');
  const iTrg = rb.indexOf('DROP TRIGGER trg_guard_taxonomy_qa_fixture_flag ON public.canonical_taxonomy_nodes;');
  const iPol = Math.max(rb.lastIndexOf('CREATE POLICY "Public read topics"'), rb.lastIndexOf('CREATE POLICY "Public candidates can view active canonical taxonomy nodes"'));
  const iTrgFns = Math.max(...Object.entries(SIGS).filter(([k]) => /^qf/.test(k)).map(([, [, h]]) => rb.indexOf(h)));
  const iHelperDrop = rb.indexOf('DROP FUNCTION public.fn_qa_fixture_question_purgeable(uuid);');
  if (iCol < 0 || iChk < 0 || iTrg < 0 || !rb.includes('DROP FUNCTION public.fn_guard_taxonomy_qa_fixture_flag();')) p.push('the flag column / check / guard not dropped');
  else if (!(iPol < iCol && iTrg < iCol && iChk < iCol)) p.push('the column is dropped before the policies / guard / check that use it');
  if (iHelperDrop < 0 || iTrgFns < 0 || iTrgFns > iHelperDrop) p.push('the purgeable helper is dropped before the trigger functions that call it are restored');
  return p;
};
withControls('M-4 rollback: chain header; 063 guards restored before the helper drop; purge + helpers dropped; anon re-granted; policies restored, then guard / check / column dropped; flag removed + audit row', m4, RB, [
  ['the anon re-grant on questions dropped', sub('GRANT SELECT ON public.questions TO anon;', '')],
  ['the flag removal dropped', sub("raw_app_meta_data - 'qa_fixture_access'", 'raw_app_meta_data')],
  ['the purge function left in place', sub('DROP FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text);\n', '')],
  ['the column left in place', sub('ALTER TABLE public.canonical_taxonomy_nodes DROP COLUMN is_qa_fixture;\n', '')],
  ['the column dropped before the policies', (s) => {
    const col = 'ALTER TABLE public.canonical_taxonomy_nodes DROP COLUMN is_qa_fixture;\n';
    return s.includes(col) ? s.replace(col, '').replace('DROP POLICY "topics: admin/staff read" ON public.topics;', `${col}DROP POLICY "topics: admin/staff read" ON public.topics;`) : s;
  }],
]);

// ------------------------------------------------------------------ M-5 the QA fixture flag (answer 1)
const m5 = (withComments) => {
  const p = [];
  const mig = withComments.replace(/--[^\n]*/g, '');
  if (!mig.includes('ALTER TABLE public.canonical_taxonomy_nodes ADD COLUMN is_qa_fixture boolean NOT NULL DEFAULT false;')) p.push('column not boolean NOT NULL DEFAULT false');
  if (!/ADD CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check CHECK \(NOT is_qa_fixture OR is_internal\);/.test(mig)) p.push('CHECK (NOT is_qa_fixture OR is_internal) missing');
  const g = blockOf(mig, 'CREATE FUNCTION public.fn_guard_taxonomy_qa_fixture_flag(');
  const gs = g ? g.prosrc : '';
  if (!g || /SECURITY DEFINER/.test(g.header) || !/SET search_path = ''/.test(g.header)) p.push('guard: not INVOKER with search_path \'\' (current_user must be the caller)');
  if (!/\(CASE WHEN TG_OP = 'INSERT' THEN NEW\.is_qa_fixture ELSE NEW\.is_qa_fixture IS DISTINCT FROM OLD\.is_qa_fixture END\)\s+AND current_user IN \('anon', 'authenticated'\) THEN\s+RAISE EXCEPTION 'TAXONOMY_QA_FIXTURE_FLAG/.test(gs)) p.push('guard: a client session can set / clear the flag');
  if (!/IF NEW\.is_qa_fixture AND NOT \(NEW\.node_type = 'TOPIC' AND NEW\.is_internal\s+AND NEW\.slug LIKE 'qa-fixture-run-%'\s+AND coalesce\(NEW\.metadata ->> 'source', ''\) LIKE 'QA\\_FIXTURE%'\) THEN\s+RAISE EXCEPTION 'TAXONOMY_QA_FIXTURE_FLAG/.test(gs)) p.push('guard: a flagged node need not be an internal qa-fixture-run- QA_FIXTURE topic');
  if (!/CREATE TRIGGER trg_guard_taxonomy_qa_fixture_flag\s+BEFORE INSERT OR UPDATE ON public\.canonical_taxonomy_nodes\s+FOR EACH ROW EXECUTE FUNCTION public\.fn_guard_taxonomy_qa_fixture_flag\(\);/.test(mig)) p.push('guard trigger not BEFORE INSERT OR UPDATE FOR EACH ROW');
  if (!mig.includes('REVOKE ALL ON FUNCTION public.fn_guard_taxonomy_qa_fixture_flag() FROM PUBLIC, anon, authenticated;')) p.push('guard function EXECUTE not revoked');
  const set = sliceBetween(mig, 'DO $qa_fixture_node$', '$qa_fixture_node$;');
  if (!/SELECT count\(\*\) INTO v_n FROM public\.canonical_taxonomy_nodes WHERE slug = 'qa-fixture-run-permanent-bank';\s+IF v_n <> 1 THEN\s+RAISE EXCEPTION/.test(set)
    || !/UPDATE public\.canonical_taxonomy_nodes\s+SET is_qa_fixture = true\s+WHERE slug = 'qa-fixture-run-permanent-bank' AND node_type = 'TOPIC' AND is_internal AND metadata ->> 'source' = 'QA_FIXTURE';\s+GET DIAGNOSTICS v_n = ROW_COUNT;\s+IF v_n <> 1 THEN\s+RAISE EXCEPTION/.test(set)) p.push('the flag is not set for exactly the 166 node (by slug, refused unless 1 row)');
  if ((mig.match(/SET is_qa_fixture = true/g) || []).length !== 1) p.push('the flag is set somewhere else too');
  const iCol = mig.indexOf('ADD COLUMN is_qa_fixture');
  const iVis = mig.indexOf('CREATE FUNCTION public.fn_question_student_visible(');
  if (iCol < 0 || iVis < iCol) p.push('the column must exist before the SQL helpers that read it are created');
  return p;
};
withControls('M-5 QA fixture flag: column + check; INVOKER guard refuses client sessions and non-fixture-shaped nodes; set for the 166 slug only (exactly 1 row)', m5, MIG, [
  ['the CHECK dropped', sub('    ADD CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check CHECK (NOT is_qa_fixture OR is_internal);', '    ADD CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check CHECK (true);')],
  ['the client-session refusal dropped', sub("       AND current_user IN ('anon', 'authenticated') THEN", "       AND false THEN")],
  ['the slug rule dropped from the shape check', sub("                                  AND NEW.slug LIKE 'qa-fixture-run-%'\n", '')],
  ['the guard made SECURITY DEFINER (current_user would be the owner)', sub("CREATE FUNCTION public.fn_guard_taxonomy_qa_fixture_flag()\nRETURNS trigger\nLANGUAGE plpgsql SET search_path = ''", "CREATE FUNCTION public.fn_guard_taxonomy_qa_fixture_flag()\nRETURNS trigger\nLANGUAGE plpgsql SECURITY DEFINER SET search_path = ''")],
  ['the flag set for every internal node', sub("     WHERE slug = 'qa-fixture-run-permanent-bank' AND node_type = 'TOPIC' AND is_internal AND metadata ->> 'source' = 'QA_FIXTURE';", '     WHERE is_internal;')],
]);

// ------------------------------------------------------------------ M-6 the purge function (answer 3)
const OWNED_KEYS = ['public.question_options.question_version_id', 'public.question_answers.question_version_id', 'public.question_version_authoring.version_id', 'public.question_sources.question_id', 'public.question_versions.question_id'];
const m6 = (withComments) => {
  const p = [];
  const mig = withComments.replace(/--[^\n]*/g, '');
  const f = blockOf(mig, PURGE_HEAD);
  if (!f) return ['fn_qa_fixture_purge_questions missing'];
  const s = f.prosrc;
  if (!/\(p_question_ids uuid\[\], p_reason text\)\s+RETURNS jsonb\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = ''/.test(f.header)) p.push('signature / RETURNS jsonb / SECURITY DEFINER / search_path \'\' not as specified');
  if (!mig.includes('REVOKE ALL ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) FROM PUBLIC, anon, authenticated;')
    || !mig.includes('GRANT EXECUTE ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) TO service_role;')
    || /GRANT [^;]*ON FUNCTION public\.fn_qa_fixture_purge_questions\([^;]*TO [^;]*(anon|authenticated|PUBLIC)/.test(mig)) p.push('EXECUTE is not service_role only');
  const hp = blockOf(mig, 'CREATE FUNCTION public.fn_qa_fixture_question_purgeable(');
  const h = hp ? hp.prosrc : '';
  if (!/AND q\.status = 'archived'/.test(h) || !/AND e\.slug = 'qa-syllabus-test'/.test(h) || !/AND n\.is_qa_fixture = true/.test(h)
    || !/JOIN public\.exams e ON e\.id = q\.exam_id/.test(h) || !/JOIN public\.canonical_taxonomy_nodes n ON n\.id = q\.canonical_topic_id/.test(h)) p.push('fn_qa_fixture_question_purgeable: not "archived AND QA exam AND is_qa_fixture topic"');
  const iLock = s.indexOf('FOR UPDATE;');
  const iAll = s.search(/SELECT count\(\*\) INTO v_bad FROM unnest\(v_ids\) AS u\(x\) WHERE NOT public\.fn_qa_fixture_question_purgeable\(u\.x\);\s+IF v_bad > 0 THEN\s+RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED/);
  const iFk = s.search(/WHERE c\.contype = 'f'\s+AND c\.confrelid IN \('public\.questions'::regclass, 'public\.question_versions'::regclass\)\s+AND ra\.attname = 'id'/);
  const iHit = s.search(/IF v_hit THEN\s+RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED/);
  const iRoom = s.search(/IF EXISTS \(SELECT 1 FROM public\.quiz_battle_rooms r WHERE r\.question_ids && v_ids\) THEN\s+RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED/);
  const iOn = s.indexOf("PERFORM pg_catalog.set_config('app.qa_fixture_purge', 'on', true);");
  const dels = ['question_options o WHERE o.question_version_id = ANY (v_vids)', 'question_answers a WHERE a.question_version_id = ANY (v_vids)', 'question_version_authoring w WHERE w.version_id = ANY (v_vids)', 'question_sources s WHERE s.question_id = ANY (v_ids)', 'question_versions v WHERE v.id = ANY (v_vids)', "questions q WHERE q.id = ANY (v_ids) AND q.status = 'archived'"].map((d) => s.indexOf(`DELETE FROM public.${d};`));
  const iOff = s.indexOf("PERFORM pg_catalog.set_config('app.qa_fixture_purge', 'off', true);");
  const iAudit = s.indexOf('INSERT INTO public.admin_audit_logs');
  if (!(iLock > 0 && iAll > iLock && iFk > iAll && iHit > iFk && iRoom > iHit && iOn > iRoom)) p.push(`refusals not all before the first delete (lock ${iLock}, every-id ${iAll}, FK ${iFk}/${iHit}, battle rooms ${iRoom}, setting ${iOn})`);
  if (dels.some((x) => x < 0) || dels.some((x, i) => i > 0 && x < dels[i - 1]) || dels[0] < iOn || iOff < dels[5]) p.push(`deletes not options → answers → authoring → sources → versions → questions inside the setting (${dels}, off ${iOff})`);
  if ((s.match(/DELETE FROM/g) || []).length !== 6) p.push('a delete beyond the 6 owned tables');
  const skip = (s.match(/CONTINUE WHEN \(v_ref\.tbl \|\| '\.' \|\| v_ref\.col\) IN \(([^;]*)\);/) || [, ''])[1].match(/'[^']+'/g) || [];
  if (JSON.stringify(skip.map((x) => x.slice(1, -1)).sort()) !== JSON.stringify([...OWNED_KEYS].sort())) p.push(`the FK skip list is not exactly the 5 owned child keys (${skip})`);
  if (!/EXECUTE format\('SELECT EXISTS \(SELECT 1 FROM %s WHERE %I = ANY \(\$1\)\)', v_ref\.tbl, v_ref\.col\)\s+INTO v_hit USING CASE WHEN v_ref\.to_question THEN v_ids ELSE v_vids END;/.test(s)) p.push('the FK reference probe is not a bound, quoted EXISTS per foreign key');
  const audit = s.slice(iAudit, s.indexOf(';', iAudit));
  if ((s.match(/INSERT INTO public\.admin_audit_logs/g) || []).length !== 1 || !/'QA_FIXTURE_PURGE'/.test(audit) || !/'question_ids', to_jsonb\(v_ids\)/.test(audit) || !/'questions', v_questions/.test(audit) || iAudit < iOff) p.push('not exactly ONE QA_FIXTURE_PURGE audit row with the ids + counts, after the deletes');
  if (!/IF v_questions <> cardinality\(v_ids\) THEN\s+RAISE EXCEPTION/.test(s)) p.push('a partial delete is not refused');
  if (!/'purged', v_questions/.test(s)) p.push("the result has no 'purged' count (scripts/e2e/_e2e-fixture-mock.cjs reads r.purged)");
  return p;
};
withControls('M-6 purge: DEFINER / search_path \'\' / service_role only; every id purgeable; no FK reference (catalog, 5 owned keys skipped) or battle room; ordered deletes inside the setting; ONE QA_FIXTURE_PURGE audit row', m6, MIG, [
  ['granted to authenticated', sub('GRANT EXECUTE ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) TO service_role, authenticated;')],
  ['the archived rule dropped from the purgeable helper', sub("           AND q.status = 'archived'\n           AND e.slug = 'qa-syllabus-test'", "           AND e.slug = 'qa-syllabus-test'")],
  ['the QA exam rule dropped', sub("           AND e.slug = 'qa-syllabus-test'\n", '')],
  ['the fixture-topic rule dropped', sub("           AND n.is_qa_fixture = true\n", '')],
  ['mock_questions skipped by the FK probe', sub("'public.question_versions.question_id');", "'public.question_versions.question_id', 'public.mock_questions.question_version_id');")],
  ['the FK refusal made a no-op', sub("        IF v_hit THEN\n            RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: %.% still references", "        IF false THEN\n            RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: %.% still references")],
  ['the audit row dropped', (s) => s.replace(/    INSERT INTO public\.admin_audit_logs \(actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason\)\n    VALUES \(NULL, 'fn_qa_fixture_purge_questions'[\s\S]*?p_reason\);\n/, '')],
  ['search_path unpinned', sub("SECURITY DEFINER\nSET search_path = ''\nAS $function$\nDECLARE\n    v_ids       uuid[];", "SECURITY DEFINER\nAS $function$\nDECLARE\n    v_ids       uuid[];")],
]);

// ------------------------------------------------------------------ M-7 the delete-guard exemptions (answer 3)
const EXEMPT_RX = (qidRx) => new RegExp(`IF COALESCE\\(current_setting\\('app\\.qa_fixture_purge', true\\), ''\\) = 'on'\\s+AND public\\.fn_qa_fixture_question_purgeable\\(${qidRx}\\) THEN\\s+RETURN OLD;\\s+END IF;\\s+RAISE EXCEPTION 'QF_IMMUTABLE_VERSION`);
const m7 = (mig) => {
  const p = [];
  const want = {
    qfVersion: ['OLD\\.question_id', "IF OLD.lifecycle_status IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN"],
    qfChild: ['\\(SELECT v\\.question_id FROM public\\.question_versions v WHERE v\\.id = OLD\\.question_version_id\\)', "IF v_old_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN"],
    qfAuthoring: ['\\(SELECT v\\.question_id FROM public\\.question_versions v WHERE v\\.id = OLD\\.version_id\\)', "IF v_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN"],
  };
  for (const [k, [qid, guard]] of Object.entries(want)) {
    const b = blockOf(mig, SIGS[k][1]);
    const s = b ? b.prosrc : '';
    const iDel = s.indexOf("IF TG_OP = 'DELETE' THEN");
    const iGuard = s.indexOf(guard, iDel);
    const m = EXEMPT_RX(qid).exec(s);
    const between = m && iGuard >= 0 ? s.slice(iGuard + guard.length, m.index) : 'x';
    if (!m || iDel < 0 || iGuard < iDel || !/^\s*(?:--[^\n]*\s*)*$/.test(between)) p.push(`${k}: the exemption is not (setting 'on' AND purgeable(<the row's question>)) right before the QF_IMMUTABLE_VERSION raise of the DELETE branch`);
    if ((s.replace(/--[^\n]*/g, '').match(/app\.qa_fixture_purge/g) || []).length !== 1) p.push(`${k}: the setting is read more than once (an exemption outside the DELETE branch?)`);
    if (iDel >= 0 && s.indexOf('app.qa_fixture_purge') < iDel) p.push(`${k}: the setting is read before the DELETE branch`);
  }
  return p;
};
withControls('M-7 delete guards: the exemption is DELETE-only and needs the setting AND fn_qa_fixture_question_purgeable(the row\'s own question)', m7, MIG, [
  ['the version guard trusts the setting alone', sub("            IF COALESCE(current_setting('app.qa_fixture_purge', true), '') = 'on'\n               AND public.fn_qa_fixture_question_purgeable(OLD.question_id) THEN", "            IF COALESCE(current_setting('app.qa_fixture_purge', true), '') = 'on' THEN")],
  ['the child guard re-checks a constant instead of the row', sub('AND public.fn_qa_fixture_question_purgeable((SELECT v.question_id FROM public.question_versions v WHERE v.id = OLD.question_version_id)) THEN', 'AND public.fn_qa_fixture_question_purgeable(NULL) IS NULL THEN')],
  ['the authoring guard exemption dropped (the purge would fail)', sub("               AND public.fn_qa_fixture_question_purgeable((SELECT v.question_id FROM public.question_versions v WHERE v.id = OLD.version_id)) THEN\n                RETURN OLD;\n            END IF;\n", '')],
]);

// ------------------------------------------------------------------ M-8 SECDEF allow-list (+ the 167-aware ratchet)
const PURGE_SIG = 'fn_qa_fixture_purge_questions(p_question_ids uuid[], p_reason text)';
const RULE_167 = /^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /;
const m8 = ({ allow, ratchet, live }) => {
  const p = [];
  let a;
  try { a = JSON.parse(allow); } catch { return ['allow-list does not parse']; }
  const e = a.functions[PURGE_SIG];
  if (!e || e.class !== 'B-service' || !Array.isArray(e.client) || e.client.length !== 0 || e.search_path !== '""') p.push('purge entry: B-service, client [], search_path ""');
  // 167 applied 2026-12-10: the marker is gone (the ratchet's pending-subtraction code stays for the next new function)
  if (!e || e.pending_migration !== undefined) p.push('purge entry still carries pending_migration although 167 is applied');
  if (!a.rules.some((r) => RULE_167.test(r))) p.push('the 167 rule line is missing');
  // + the LATER reviewed raise RBAC-FIX (178: +7 total, +6 client / A, +1 B-service), with its rule line
  const r178 = a.rules.some((r) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /.test(r)) ? 1 : 0;
  // + RBAC-FIX 179 (+5 total, client / A net +1, B-service +4, anon_or_public +1 for fn_has_permission), with its rule line
  const r179 = a.rules.some((r) => /^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /.test(r)) ? 1 : 0;
  // + RBAC-RB 180 (+2 total / client / A: fn_team_overview, fn_team_find_account), with its rule line
  const r180 = a.rules.some((r) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(r)) ? 1 : 0;
  // + PRIVACY-1 181 (+4 total, client / A +3, B-service +1), with its rule line
  const r181 = a.rules.some((r) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(r)) ? 1 : 0;
  // + the LATER reviewed raise PAY-1 P1 182 (owner change B, 21 Dec 2026): +3 total, +1 client / A (fn_pro_quote), +1 B-trigger,
  // +1 B-service while both order signatures are listed, with its rule line
  const p1 = a.rules.some((r) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(r)) ? 1 : 0;
  const p1a = a.rules.some((r) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(r)) ? 1 : 0; // PAY-1 P1 apply: −1 total / B-service
  const r183 = a.rules.some((r) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(r)) ? 1 : 0; // ONBOARD-1 Phase C 183: +1 total / client / A
  const r186 = a.rules.some((r) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(r)) ? 1 : 0; // OTP-ATTEMPT-LIMIT 186: +1 total / B-service
  const r189 = a.rules.some((r) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(r)) ? 2 : 0; // SIGNED-IN-DEVICES 189: +2 total / client / A
  const r193 = a.rules.some((r) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(r)) ? 1 : 0; // MOCK-RULES 2a 193: +1 total / client / A (fn_set_free_limits_enabled)
  const r197 = a.rules.some((r) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(r)) ? 1 : 0; // TOPIC-MASTERY-1 197: +1 total / client / A (fn_topic_status)
  if (a.max.total !== 137 + 7 * r178 + 5 * r179 + 2 * r180 + 4 * r181 + 3 * p1 - p1a + r183 + r186 + r189 + r193 + r197 || a.max['B-service'] !== 44 + r178 + 4 * r179 + r181 + p1 - p1a + r186 || a.max.client_executable_callable !== 62 + 6 * r178 + r179 + 2 * r180 + 3 * r181 + p1 + r183 + r189 + r193 + r197 || a.max.A !== 62 + 6 * r178 + r179 + 2 * r180 + 3 * r181 + p1 + r183 + r189 + r193 + r197 || a.max.anon_or_public !== 10 + r179 || a.max['B-trigger'] !== 18 + p1) p.push(`max ${JSON.stringify(a.max)} ≠ 137 / B-service 44 (+ RBAC-FIX 178, 179) (others unchanged)`);
  if (Object.keys(a.functions).some((k) => /fn_question_student_visible|fn_question_encountered|fn_memory_lock_servable_ids|fn_qa_fixture_question_purgeable|fn_guard_taxonomy_qa_fixture_flag/.test(k))) p.push('an INVOKER helper is listed as SECURITY DEFINER');
  if (!/function effectiveMax\(max, functions, liveSigs\)/.test(ratchet) || !/b\.pending_migration && !liveSigs\.has\(sig\)/.test(ratchet) || !/sr5Problems\(counts, eff\.max\)/.test(ratchet)) p.push('test_secdef_ratchet.cjs does not subtract pending, not-live entries from max');
  if (!/SR-5p PENDING/.test(ratchet)) p.push('the ratchet has no SR-5p negative controls');
  for (const [file, src] of Object.entries(live)) if (!/b\.pending_migration && !sigs\.includes\(s\)/.test(src)) p.push(`${file}: SECURITY DEFINER total not 167-aware`);
  return p;
};
const M8_IN = {
  allow: read('scripts/secdef/allowlist.json'),
  ratchet: read('scripts/test_secdef_ratchet.cjs'),
  live: { 'scripts/live/test_exam_logo1.cjs': read('scripts/live/test_exam_logo1.cjs'), 'scripts/live/test_publish_confirm.cjs': read('scripts/live/test_publish_confirm.cjs') },
};
withControls('M-8 SECDEF: the purge function allow-listed (B-service, no client, "", pending 167), rule line, max 137 / 44; the ratchet + live totals subtract a pending entry', m8, M8_IN, [
  ['pending_migration back on the applied purge entry', { ...M8_IN, allow: M8_IN.allow.replace('"search_path": "\\"\\"",\n   "reason": "SECURITY-HARDENING (migration 167, owner answers', '"search_path": "\\"\\"",\n   "pending_migration": "20261210000167_security_hardening.sql",\n   "reason": "SECURITY-HARDENING (migration 167, owner answers') }],
  ['max not raised', { ...M8_IN, allow: M8_IN.allow.replace('"total": 163', '"total": 162') }],
  ['a client grant on the purge', { ...M8_IN, allow: JSON.stringify((() => { const j = JSON.parse(M8_IN.allow); j.functions[PURGE_SIG].client = ['authenticated']; return j; })()) }],
  ['the ratchet ignores pending', { ...M8_IN, ratchet: M8_IN.ratchet.replace('sr5Problems(counts, eff.max)', 'sr5Problems(counts, base.max)') }],
  ['a live total pinned to max.total again', { ...M8_IN, live: { ...M8_IN.live, 'scripts/live/test_exam_logo1.cjs': M8_IN.live['scripts/live/test_exam_logo1.cjs'].replace('b.pending_migration && !sigs.includes(s)', 'false') } }],
]);

// ------------------------------------------------------------------ M-9 the e2e fixture delete: archive, then purge
const E2E_FILE = 'scripts/e2e/_e2e-fixture-mock.cjs';
const m9 = (src) => {
  const p = [];
  const i = src.indexOf('async function purgeOrArchiveQuestions(');
  const body = i < 0 ? '' : src.slice(i, src.indexOf('\n}\n', i));
  const iUpd = body.indexOf("update public.questions set status = 'archived'");
  const iSp = body.indexOf("'SAVEPOINT qa_fixture_purge'");
  const iCall = body.indexOf('select public.fn_qa_fixture_purge_questions($1::uuid[], $2)');
  const iRb = body.indexOf("'ROLLBACK TO SAVEPOINT qa_fixture_purge'");
  if (!body) p.push('purgeOrArchiveQuestions missing');
  if (!(iUpd >= 0 && iSp > iUpd && iCall > iSp && iRb > iCall)) p.push('order must be: archive → SAVEPOINT → purge call → ROLLBACK TO SAVEPOINT on refusal');
  if (/delete from public\.(questions|question_versions|question_options|question_answers|question_version_authoring|question_sources)\b/i.test(src)) p.push('a direct question DELETE (only the purge function deletes)');
  if (/set_config\(\s*'app\.qa_fixture_purge'/.test(src)) p.push('the e2e script sets app.qa_fixture_purge itself');
  return p;
};
withControls('M-9 _e2e-fixture-mock.cjs: archive first, then the purge function in a SAVEPOINT (a refusal keeps the archive); no direct question delete, no forged setting', m9, read(E2E_FILE), [
  ['purge before the archive (the old order)', (s0) => {
    const i = s0.indexOf('async function purgeOrArchiveQuestions(');
    const j = s0.indexOf('\n}\n', i);
    return s0.slice(0, i) + "async function purgeOrArchiveQuestions(q, ids, reason) {\n  await q('SAVEPOINT qa_fixture_purge');\n  await q(`select public.fn_qa_fixture_purge_questions($1::uuid[], $2) r`, [ids, reason]);\n  await q('ROLLBACK TO SAVEPOINT qa_fixture_purge');\n  await q(`update public.questions set status = 'archived' where id = any($1::uuid[])`, [ids]);" + s0.slice(j);
  }],
  ['no savepoint rollback on a refusal', sub("    await q('ROLLBACK TO SAVEPOINT qa_fixture_purge');\n", '')],
  ['a forged setting + direct delete', sub("  const n = (await q(", "  await q(\"select set_config('app.qa_fixture_purge', 'on', true)\");\n  await q('delete from public.question_options where question_version_id = any($1::uuid[])', [ids]);\n  const n = (await q(")],
]);

// ------------------------------------------------------------------ M-10 the live gate covers the owner answers
const LIVE_FILE = 'scripts/live/test_security_hardening_167_live.cjs';
const LIVE_IDS = ['SH-0 ', 'SH-0b', 'SH-1', 'GT-1', 'FX-1', 'FG-1', 'BT-1', 'BT-2', 'BT-3', 'PR-1', 'ML-1', 'ML-2', 'ML-3', 'HI-1', 'MP-1', 'QF-1', 'RD-1', 'RD-2', 'PG-1', 'PG-2', 'PG-3', 'PG-4',
  'NC-1 ', 'NC-2', 'NC-3', 'NC-4', 'NC-5', 'NC-6', 'NC-7', 'NC-8', 'NC-9', 'NC-10', 'NC-11'];
const m10 = (src) => {
  const p = [];
  if (!/^require\('\.\.\/db\/safe-net\.cjs'\);/m.test(src)) p.push('SAFE-NET not required first');
  if (!/await withLiveTransaction\(c, async \(\) => \{/.test(src)) p.push('not ONE withLiveTransaction (rolled back)');
  if (/\bBEGIN;/.test(src) || /COMMIT/.test(src)) p.push('a literal BEGIN; / COMMIT');
  if (!/const GATE = 'SEC-HARDEN-167';/.test(src) || !/CYCLE_YEARS\[GATE\]/.test(src)) p.push("gate key 'SEC-HARDEN-167' + its CYCLE_YEARS year");
  for (const id of LIVE_IDS) if (!src.includes(`chk('${id}`) && !src.includes(`nc('${id}`) && !src.includes('chk(`' + id)) p.push(`check ${id.trim()} missing`);
  if (!/'submitted'\); \/\/ S1: SKIPPED/.test(src) || !/'in_progress'\); \/\/ S2/.test(src) || !/other, 'submitted'\); \/\/ S4/.test(src)) p.push('the attempt fixtures (skipped / in-progress / another user) are missing');
  if (!/realShaped: await refusedNothing\(\[X\.qid\]\)/.test(src) || !/notArchived: await refusedNothing\(\[B\.qid\]\)/.test(src) || !/qaExamNonFixtureTopic: await refusedNothing\(\[N3\.qid\]\)/.test(src) || !/inMockQuestions: await refusedNothing\(\[mq\.questionId\]\)/.test(src)) p.push('a purge refusal case is missing');
  if (!/set_config\('app\.qa_fixture_purge', 'on', true\)/.test(src)) p.push('the forged-setting case is missing');
  return p;
};
withControls('M-10 SEC-HARDEN-167-LIVE: safe-net first, ONE rolled-back transaction, key SEC-HARDEN-167, every answer-1/2/3 check + NC-1..11, the attempt and purge-refusal fixtures', m10, read(LIVE_FILE), [
  ['GT-1 removed', sub("chk('GT-1", "chk('XX-1")],
  ['the in-progress fixture removed', sub("'in_progress'); // S2", "'submitted'); // S2")],
  ['the mock-referenced refusal removed', sub('inMockQuestions: await refusedNothing([mq.questionId])', 'inMockQuestions: { refused: true, same: true, audits: 0 }')],
  ['a literal BEGIN', (s0) => s0 + '\n// BEGIN;\n'],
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
    const U = (app, extra = {}) => ({ id: 'u1', email: 'student@example.com', app_metadata: app, user_metadata: {}, ...extra });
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
// (DASHBOARD-READS-FIX removed the dashboard's mastery read, its only entry: no exception left)
const EMBED_NO_FILL = {};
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
  const page = src('app/(focus)/memory-lock/session/page.tsx');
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
  withControls('R-2 own-row reads that embed a taxonomy node fill the hidden QA fixture names; Memory Lock fills names + serves only servable ids', r2, r2Input, [
    ['a planted own-row embed without a fill', { ...r2Input, stmts: [...stmts, plantedVault] }],
    ['a Mistake Vault fill removed', { ...r2Input, mutated: 'fill', src: srcOf({ 'services/planted-vault.service.ts': '', 'services/mistake.service.ts': read('services/mistake.service.ts').replace('    await fillHiddenTopics(vaultRows, (r) => r.topic_id);\n', '') }) }],
    ['the Memory Lock servable filter removed from the page', { ...r2Input, mutated: 'page', src: srcOf({ 'services/planted-vault.service.ts': '', 'app/(focus)/memory-lock/session/page.tsx': read('app/(focus)/memory-lock/session/page.tsx').replace('const ids = await memoryLockServableIds(session.user.id, ', 'const ids = (') }) }],
  ]);

  console.log(`\nSEC-HARDEN-167: ${failed === 0 ? `${passed}/${passed} passed` : `FAILURES (${failed} of ${passed + failed})`}`);
  process.exit(failed === 0 ? 0 : 1);
})();
