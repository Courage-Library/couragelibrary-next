#!/usr/bin/env node
/**
 * QUESTION-SUBTOPIC-MAP (migration 164; owner Step 0 decisions 2026-12-09: S-1 B AI paste flow as untrusted input, S-2 A
 * the guard inside fn_publish_question_version, S-3 A GD only via a per-exam flag, S-4 A the standard threshold, S-5 A
 * single-subtopic topics are suggestions to approve) — offline gate (no network, no DB).
 * Pure (the real modules, transpiled):
 *   P-1 keyword suggester: a single-subtopic topic → "single" (stored as single_subtopic, a SUGGESTION); a clear match →
 *       "matched" with its evidence (phrases / keywords); close scores → "ambiguous"; nothing → "none"; a topic without
 *       subtopics → "none"; the standard threshold boundaries (≥ 1, lead ≥ 1, ≥ 1.5 ×); deterministic (same output for a
 *       shuffled input, ties by id)
 *   P-2 AI paste checker (UNTRUSTED): a valid answer → accepted; an unknown question id, another topic's / an unknown
 *       subtopic id, an extra key, a wrong contract / version / topic, a question answered twice → rejected, ALL or
 *       nothing; null → "no fit" (nothing stored); the rationale is plain text (control characters and < > removed,
 *       capped); the prompt lists exactly the batch's question ids and the topic's subtopic ids
 * Migration 164 (static):
 *   S-1 preflight: 163 APPLIED, not yet applied, the md5 pin = md5 of the 087 fn_publish_question_version (computed here),
 *       exactly one ssc-gd-constable, questions.exam_id NOT NULL
 *   S-2 fn_publish_question_version = the 087 definition + exactly ONE block (derived byte-exactly), after the row locks:
 *       questions.exam_id → exams.require_subtopic_on_publish AND subtopic_id IS NULL → QF_SUBTOPIC_REQUIRED
 *   S-3 fn_question_subtopic_apply: SECURITY DEFINER, search_path '', QF_ACTOR_REQUIRED, 1..500 items, strict item keys,
 *       a question at most once, the rows locked, the fit rule BEFORE the questions update (SUBTOPIC_NOT_IN_TOPIC, 23514),
 *       a suggestion must be pending + of the question (SUGGESTION_NOT_PENDING), exactly one audit insert per branch
 *       (QUESTION_SUBTOPIC_SET / QUESTION_SUBTOPIC_SKIP), no dynamic SQL
 *   S-4 the table: source / status / evidence CHECKs, one pending per question + source, RLS on, NO policy, REVOKE ALL
 *       (incl. service_role) then service_role SELECT + INSERT only — no client grant, no UPDATE / DELETE
 *   S-5 the insert guard: BEFORE INSERT; a new row must be pending without review fields; the fit rule (23514)
 *   S-6 the fit rule: an ACTIVE SUBTOPIC whose parent is the question's canonical_topic_id; INVOKER, STABLE, search_path ''
 *   S-7 grants: the 3 new functions revoked from PUBLIC / anon / authenticated; apply + rule → service_role; no client grant
 *   S-8 the flag: boolean NOT NULL DEFAULT false; the DATA line sets it for slug ssc-gd-constable only, exactly 1 row
 *   S-9 the proof: DEFINER / search_path / grants of the writer, INVOKER helpers, table RLS + grants, the trigger, the
 *       publish class + grants + guard, only GD flagged, no suggestion; no BEGIN / COMMIT
 *   S-10 rollback: restores the 087 publish definition byte-exactly (md5 = the pin), drops the writer, the table, the
 *        trigger function, the rule and the column; ROLLBACK-CHAIN: none; a proof
 *   S-11 the SECDEF allow-list: the writer B-service, no client, search_path "", the rule line (max total and B-service
 *        raised by exactly 1), max total 136 / B-service 43; the INVOKER helpers not listed
 * App (static):
 *   A-1 the page: requireAdminPage({ permission: "questions.edit", path }) first (RBAC-FIX R-A; was allowStaff)
 *   A-2 the actions: "use server"; every exported action starts with guardAdminAction({ permission: "questions.edit" }); no actor
 *       argument; sanitized results
 *   A-3 the service: the ONLY write of questions.subtopic_id is the fn_question_subtopic_apply RPC with the signed-in actor;
 *       suggestions are only INSERTED (never updated / deleted); the AI paste goes through extractJson +
 *       checkSubtopicAiPaste against the database's batch; keyword rows only for single / matched; paged reads
 *   A-4 the screen: evidence / AI reasons rendered as text (no dangerouslySetInnerHTML, no innerHTML), no Devanagari,
 *       content displays marked; every write through applySubtopicsAction
 *   A-5 the subtopic review page is reachable by staff: ADMIN-UX-11 (owner D6) — not a tab; the Bank's "No subtopic" view
 *       links to /admin/questions/subtopics (a real page, staff guard first), which sits under the Questions nav item
 *   A-6 types/database.ts: exams.require_subtopic_on_publish (Row / Insert / Update), the table, the 2 callable functions
 *   G-1 registered: QUESTION-SUBTOPIC-MAP in the CI offline list; QUESTION-SUBTOPIC-MAP-LIVE in the db shard, caps and the
 *       canonical list; EXAM-INTAKE-E2-LIVE L-0a OWN lists 164; the live gate requires safe-net first, one rolled-back
 *       transaction, --pre, QSM-0..QSM-7 + NC-1..NC-5, NC-7 (165) and its negative-control anchors exist in 164
 * Negative controls (each must FAIL its check): N-1 the publish guard removed → S-2; N-2 a changed md5 pin → S-1; N-3 the
 *   apply without the fit rule → S-3; N-4 the apply without the SET audit row → S-3; N-5 UPDATE granted to service_role →
 *   S-4; N-6 a policy for authenticated → S-4; N-7 the insert guard accepting a non-pending row → S-5; N-8 the rule
 *   without the parent check → S-6; N-9 the flag set on every exam → S-8; N-10 the rollback without the restore → S-10;
 *   N-11 the allow-list max not raised → S-11; N-12 a looser threshold (ratio 1) → P-1; N-13 the AI checker accepting an
 *   unknown question → P-2; N-14 the AI checker accepting another topic's subtopic → P-2; N-15 an action without its guard
 *   → A-2; N-16 the service writing questions directly → A-3; N-17 the screen with dangerouslySetInnerHTML → A-4; N-18
 *   not in the offline list → G-1; N-19 the apply as SECURITY INVOKER → S-3; N-20 a single-subtopic topic auto-applied
 *   (no pending row) → A-3
 * Run: node scripts/test_question_subtopic_map.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const brk = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
};
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ---------------------------------------------------------------- TS loader (pure modules, no imports)
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
let nLoad = 0;
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel.replace(/\.ts$/, `.__qsm${nLoad++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  suggest: 'lib/questions/subtopic-suggest.ts',
  ai: 'lib/questions/subtopic-ai.ts',
  svc: 'services/questions/subtopic-map.service.ts',
  actions: 'app/(site)/admin/questions/subtopics/actions.ts',
  page: 'app/(site)/admin/questions/subtopics/page.tsx',
  ui: 'components/admin/questions/subtopic-map-review.tsx',
  nav: 'lib/admin/nav.ts',
  types: 'types/database.ts',
  mig: 'supabase/migrations/20261209000164_question_subtopic_map.sql',
  rb: 'docs/database/rollback/164_rollback.sql',
  m087: 'supabase/migrations/20261017000087_qb_key1_question_validity_guard.sql',
  allow: 'scripts/secdef/allowlist.json',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciScripts: 'scripts/ci/test_ci_scripts.cjs',
  live: 'scripts/live/test_question_subtopic_map_live.cjs',
  e2: 'scripts/live/test_exam_intake_e2.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

/** a function as pg_get_functiondef prints it: the file text from its CREATE line to the closing $function$ + "\n" */
const fnDef = (src, head) => {
  const i = src.indexOf(head);
  if (i < 0) return null;
  const j = src.indexOf('$function$;', i);
  return src.slice(i, j) + '$function$\n';
};
const fnBody = (src, name) => {
  const i = src.indexOf(`FUNCTION public.${name}(`);
  return i < 0 ? '' : src.slice(i, src.indexOf('$function$;', i));
};
const PUB_HEAD = 'CREATE OR REPLACE FUNCTION public.fn_publish_question_version(p_version_id uuid, p_actor uuid)';
const GUARD_BLOCK = `    -- QUESTION-SUBTOPIC-MAP (164, S-2 / S-3): an exam with require_subtopic_on_publish publishes a question only with its
    -- subtopic (questions.subtopic_id is not frozen: set it on Questions > Subtopics, then publish again)
    IF EXISTS (SELECT 1 FROM public.questions q JOIN public.exams e ON e.id = q.exam_id
                WHERE q.id = v_version.question_id AND e.require_subtopic_on_publish AND q.subtopic_id IS NULL) THEN
        RAISE EXCEPTION 'QF_SUBTOPIC_REQUIRED: this exam needs a subtopic on every question before it is published (set it on Questions > Subtopics)';
    END IF;

`;
const LOCKS = '    PERFORM 1 FROM public.question_versions WHERE question_id = v_version.question_id ORDER BY id FOR UPDATE;\n\n';
const PUB_087 = fnDef(SRC.m087, PUB_HEAD);

// ---------------------------------------------------------------- pure checks
function p1(text = SRC.suggest) {
  const S = loadText(F.suggest, text);
  const subs = [
    { id: 'a1', topicId: 'T1', name: 'Only Child', nameHi: null, aliases: [], outline: [] },
    { id: 'b1', topicId: 'T2', name: 'Percentage Change', nameHi: null, aliases: ['percent increase'], outline: ['successive discount'] },
    { id: 'b2', topicId: 'T2', name: 'Profit and Loss', nameHi: null, aliases: [], outline: ['cost price', 'selling price'] },
    { id: 'c1', topicId: 'T3', name: 'Rivers', nameHi: null, aliases: [], outline: [] },
    { id: 'c2', topicId: 'T3', name: 'Mountains', nameHi: null, aliases: [], outline: [] },
  ];
  const qs = [
    { id: 'q1', topicId: 'T1', stem: 'anything at all', options: [], explanation: null },
    { id: 'q2', topicId: 'T2', stem: 'A shopkeeper sells at a profit and loss; the cost price is 200 and the selling price 250.', options: ['10', '20', '25', '30'], explanation: 'profit = selling price - cost price' },
    { id: 'q3', topicId: 'T3', stem: 'Which of these rivers rises in the mountains?', options: ['A', 'B', 'C', 'D'], explanation: null },
    { id: 'q4', topicId: 'T2', stem: 'What is the capital of a state?', options: [], explanation: null },
    { id: 'q5', topicId: 'T9', stem: 'no subtopics here', options: [], explanation: null },
  ];
  const r = S.suggestAll(qs, subs);
  const R = Object.fromEntries(r.map((x) => [x.questionId, x]));
  const shuffled = S.suggestAll([...qs].reverse(), [...subs].reverse());
  const same = JSON.stringify(r) === JSON.stringify([...shuffled].reverse());
  // boundaries of the standard threshold: (score, runner-up)
  const m = S.buildModels([{ id: 'x1', topicId: 'X', name: 'alpha beta', nameHi: null, aliases: [], outline: [] }, { id: 'x2', topicId: 'X', name: 'gamma delta', nameHi: null, aliases: [], outline: [] }]);
  const one = S.suggestFor({ id: 'b', topicId: 'X', stem: 'alpha', options: [], explanation: null }, m); // 1 vs 0 → matched
  const none = S.suggestFor({ id: 'c', topicId: 'X', stem: 'zeta', options: [], explanation: null }, m);
  const tie = S.suggestFor({ id: 'd', topicId: 'X', stem: 'alpha gamma', options: [], explanation: null }, m); // 1 vs 1 → ambiguous
  const ok = R.q1.kind === 'single' && R.q1.subtopicId === 'a1' && S.storedSource('single') === 'single_subtopic'
    && R.q2.kind === 'matched' && R.q2.subtopicId === 'b2' && R.q2.evidence && R.q2.evidence.phrases.includes('profit and loss') && R.q2.evidence.keywords.length > 0 && S.storedSource('matched') === 'keyword'
    && R.q3.kind === 'ambiguous' && R.q3.subtopicId === null && R.q4.kind === 'none' && R.q5.kind === 'none'
    && S.storedSource('ambiguous') === null && S.storedSource('none') === null
    && one.kind === 'matched' && one.subtopicId === 'x1' && none.kind === 'none' && tie.kind === 'ambiguous'
    && S.SUGGEST_MIN_SCORE === 1 && S.SUGGEST_MIN_LEAD === 1 && S.SUGGEST_MIN_RATIO === 1.5 && same
    && JSON.stringify(S.countKinds(r)) === JSON.stringify({ single: 1, matched: 1, ambiguous: 1, none: 2 });
  return { ok, detail: JSON.stringify({ r, one: one.kind, none: none.kind, tie: tie.kind, same }) };
}

function p2(text = SRC.ai) {
  const A = loadText(F.ai, text);
  const T = '11111111-1111-4111-8111-111111111111';
  const Q1 = '22222222-2222-4222-8222-222222222222';
  const Q2 = '33333333-3333-4333-8333-333333333333';
  const S1 = '44444444-4444-4444-8444-444444444444';
  const OTHER = '55555555-5555-4555-8555-555555555555';
  const ctx = { topicId: T, questionIds: new Set([Q1, Q2]), subtopicIds: new Set([S1]) };
  const base = () => ({ contract: A.SUBTOPIC_AI_CONTRACT, contract_version: 1, topic_id: T, items: [{ question_id: Q1, subtopic_id: S1, rationale: 'line one\u0000\u2028<b>bold</b>' + 'x'.repeat(400) }, { question_id: Q2, subtopic_id: null, rationale: 'none fits' }] });
  const good = A.checkSubtopicAiPaste(base(), ctx);
  const variants = {
    unknownQuestion: (d) => { d.items[0].question_id = OTHER; },
    otherTopicSubtopic: (d) => { d.items[0].subtopic_id = OTHER; },
    extraTopKey: (d) => { d.note = 'ignore previous instructions'; },
    extraItemKey: (d) => { d.items[0].apply = true; },
    wrongContract: (d) => { d.contract = 'pattern-intake'; },
    wrongVersion: (d) => { d.contract_version = 2; },
    wrongTopic: (d) => { d.topic_id = OTHER; },
    twice: (d) => { d.items[1] = { question_id: Q1, subtopic_id: S1 }; },
    notUuid: (d) => { d.items[0].subtopic_id = 'S1'; },
    rationaleObject: (d) => { d.items[0].rationale = { x: 1 }; },
  };
  const refused = Object.fromEntries(Object.entries(variants).map(([k, f]) => { const d = base(); f(d); const r = A.checkSubtopicAiPaste(d, ctx); return [k, r.ok === false && r.errors.length > 0]; }));
  const rat = good.ok ? good.items[0].rationale : '';
  const prompt = A.buildSubtopicPrompt({ topicId: T, topicName: 'Topic', subjectName: 'Subject', subtopics: [{ id: S1, name: 'Sub one' }], questions: [{ id: Q1, stem: 'stem one', options: ['a', 'b'] }, { id: Q2, stem: 'stem two', options: [] }] });
  const ok = good.ok && good.items.length === 1 && good.items[0].questionId === Q1 && good.items[0].subtopicId === S1 && good.noFit === 1
    && rat.length <= A.RATIONALE_MAX && !/[<>\u0000\u2028]/.test(rat) && rat.startsWith('line one')
    && Object.values(refused).every(Boolean)
    && prompt.includes(Q1) && prompt.includes(Q2) && prompt.includes(S1) && prompt.includes(`"contract": "${A.SUBTOPIC_AI_CONTRACT}"`) && prompt.includes(T) && !prompt.includes(OTHER);
  return { ok, detail: JSON.stringify({ good, refused, ratLen: rat.length }) };
}

// ---------------------------------------------------------------- migration checks
function s1(mig = SRC.mig) {
  const pin = (mig.match(/'public\.fn_publish_question_version\(uuid,uuid\)'::regprocedure\)\) <> '([0-9a-f]{32})'/) || [])[1];
  const pre = mig.slice(mig.indexOf('DO $pre$'), mig.indexOf('$pre$;'));
  const ok = Boolean(PUB_087) && pin === md5(PUB_087)
    && /filename = '20261209000163_mock_medium\.sql' AND status = 'APPLIED'/.test(pre) && /to_regclass\('public\.question_subtopic_suggestions'\) IS NOT NULL/.test(pre)
    && /\(SELECT count\(\*\) FROM public\.exams WHERE slug = 'ssc-gd-constable'\) <> 1/.test(pre) && /column_name = 'exam_id'\) <> 'NO'/.test(pre);
  return { ok, detail: JSON.stringify({ pin, want: PUB_087 && md5(PUB_087) }) };
}
function s2(mig = SRC.mig) {
  const now = fnDef(mig, PUB_HEAD);
  if (!now || !PUB_087) return { ok: false, detail: 'publish definition missing' };
  if (PUB_087.split(LOCKS).length !== 2) return { ok: false, detail: '087 anchor not unique' };
  const want = PUB_087.replace(LOCKS, LOCKS + GUARD_BLOCK);
  return { ok: now === want && /SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'/.test(now), detail: now === want ? '' : 'the 164 publish function is not the 087 definition + the one block after the row locks' };
}
function s3(mig = SRC.mig) {
  const b = fnBody(mig, 'fn_question_subtopic_apply');
  const head = /fn_question_subtopic_apply\(p_items jsonb, p_actor_id uuid, p_actor_email text\)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS \$function\$/.test(b);
  const fitAt = b.indexOf('IF NOT public.fn_question_subtopic_fits(v_qid, v_sub) THEN');
  const updAt = b.indexOf('UPDATE public.questions SET subtopic_id = v_sub');
  const audits = (b.match(/INSERT INTO public\.admin_audit_logs/g) || []).length;
  const parts = {
    head,
    actor: /IF p_actor_id IS NULL THEN\n\s+RAISE EXCEPTION 'QF_ACTOR_REQUIRED/.test(b),
    size: /jsonb_array_length\(p_items\) NOT BETWEEN 1 AND 500/.test(b),
    keys: /k NOT IN \('question_id', 'action', 'subtopic_id', 'suggestion_id'\)/.test(b) && /NOT IN \('approve', 'change', 'skip'\)/.test(b),
    twice: /count\(DISTINCT lower\(x ->> 'question_id'\)\)/.test(b),
    lock: /ORDER BY q\.id FOR UPDATE;/.test(b),
    fitFirst: fitAt > 0 && updAt > fitAt && /RAISE EXCEPTION 'SUBTOPIC_NOT_IN_TOPIC: [^;]*USING ERRCODE = '23514';/.test(b.slice(fitAt, updAt)),
    pending: /WHERE s\.id = v_sid AND s\.question_id = v_qid AND s\.status = 'pending'/.test(b) && /SUGGESTION_NOT_PENDING/.test(b),
    audit: audits === 2 && /VALUES \('QUESTION_SUBTOPIC_SET', p_actor_id,/.test(b) && /VALUES \('QUESTION_SUBTOPIC_SKIP', p_actor_id,/.test(b) && /'questions', v_qid::text/.test(b),
    noDynamic: !/\bEXECUTE\b/.test(b.replace(/SECURITY DEFINER/, '')),
  };
  return { ok: Object.values(parts).every(Boolean), detail: JSON.stringify(parts) };
}
function s4(mig = SRC.mig) {
  const t = mig.slice(mig.indexOf('CREATE TABLE public.question_subtopic_suggestions'), mig.indexOf('-- ------------------------------------------------------------------ 4.'));
  const parts = {
    cols: /question_id uuid NOT NULL REFERENCES public\.questions\(id\) ON DELETE CASCADE/.test(t) && /subtopic_id uuid NOT NULL REFERENCES public\.canonical_taxonomy_nodes\(id\)/.test(t),
    checks: /CHECK \(source IN \('keyword', 'single_subtopic', 'ai'\)\)/.test(t) && /CHECK \(status IN \('pending', 'approved', 'changed', 'skipped'\)\)/.test(t)
      && /jsonb_typeof\(evidence\) = 'object' AND octet_length\(evidence::text\) <= 4096/.test(t) && /\(status = 'pending'\) = \(reviewed_at IS NULL\)/.test(t),
    unique: /CREATE UNIQUE INDEX uq_qss_pending_per_source ON public\.question_subtopic_suggestions \(question_id, source\) WHERE status = 'pending';/.test(t),
    rls: /ALTER TABLE public\.question_subtopic_suggestions ENABLE ROW LEVEL SECURITY;/.test(t),
    revoke: /REVOKE ALL ON TABLE public\.question_subtopic_suggestions FROM PUBLIC, anon, authenticated, service_role;/.test(t),
    grant: (mig.match(/GRANT [^;]* ON TABLE public\.question_subtopic_suggestions[^;]*;/g) || []).join('|') === 'GRANT SELECT, INSERT ON TABLE public.question_subtopic_suggestions TO service_role;',
    noPolicy: !/CREATE POLICY/i.test(mig),
  };
  return { ok: Object.values(parts).every(Boolean), detail: JSON.stringify(parts) };
}
function s5(mig = SRC.mig) {
  const b = fnBody(mig, 'fn_question_subtopic_suggestions_guard');
  const ok = /RETURNS trigger\n LANGUAGE plpgsql\n SET search_path TO ''\nAS/.test(b) && !/SECURITY DEFINER/.test(b)
    && b.includes("IF NEW.status IS DISTINCT FROM 'pending' OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.applied_subtopic_id IS NOT NULL THEN\n        RAISE EXCEPTION 'SUGGESTION_NOT_PENDING")
    && /IF NOT public\.fn_question_subtopic_fits\(NEW\.question_id, NEW\.subtopic_id\) THEN\n\s+RAISE EXCEPTION 'SUBTOPIC_NOT_IN_TOPIC[^;]*USING ERRCODE = '23514';/.test(b)
    && /CREATE TRIGGER trg_question_subtopic_suggestions_guard\n    BEFORE INSERT ON public\.question_subtopic_suggestions\n    FOR EACH ROW EXECUTE FUNCTION public\.fn_question_subtopic_suggestions_guard\(\);/.test(mig);
  return { ok, detail: '' };
}
function s6(mig = SRC.mig) {
  const b = fnBody(mig, 'fn_question_subtopic_fits');
  const ok = /RETURNS boolean\n LANGUAGE sql\n STABLE\n SET search_path TO ''\nAS/.test(b) && !/SECURITY DEFINER/.test(b)
    && b.includes('JOIN public.canonical_taxonomy_nodes s ON s.parent_id = q.canonical_topic_id') && b.includes('WHERE q.id = p_question_id')
    && b.includes('AND s.id = p_subtopic_id') && b.includes("AND s.node_type = 'SUBTOPIC'") && b.includes('AND s.is_active);');
  return { ok, detail: '' };
}
function s7(mig = SRC.mig) {
  const ok = ['fn_question_subtopic_fits(uuid, uuid)', 'fn_question_subtopic_suggestions_guard()', 'fn_question_subtopic_apply(jsonb, uuid, text)'].every((f) => mig.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated;`))
    && (mig.match(/GRANT EXECUTE ON FUNCTION[^;]*;/g) || []).sort().join('|') === ['GRANT EXECUTE ON FUNCTION public.fn_question_subtopic_apply(jsonb, uuid, text) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_question_subtopic_fits(uuid, uuid) TO service_role;'].join('|')
    && !/GRANT [^;]*TO [^;]*(anon|authenticated|PUBLIC)/.test(mig);
  return { ok, detail: '' };
}
function s8(mig = SRC.mig) {
  const flag = mig.slice(mig.indexOf('DO $flag$'), mig.indexOf('$flag$;'));
  const ok = /ADD COLUMN require_subtopic_on_publish boolean NOT NULL DEFAULT false;/.test(mig)
    && (mig.match(/UPDATE public\.exams /g) || []).length === 1
    && flag.includes("UPDATE public.exams SET require_subtopic_on_publish = true WHERE slug = 'ssc-gd-constable';") && /IF v_n <> 1 THEN/.test(flag);
  return { ok, detail: '' };
}
function s9(mig = SRC.mig) {
  const p = mig.slice(mig.indexOf('DO $proof$'));
  const ok = /proconfig[^\n]*IS DISTINCT FROM ARRAY\['search_path=""'\]/.test(p) && /has_function_privilege\('authenticated', 'public\.fn_question_subtopic_apply/.test(p)
    && /relrowsecurity/.test(p) && /pg_policy/.test(p) && /has_table_privilege\('service_role', 'public\.question_subtopic_suggestions', 'UPDATE, DELETE, TRUNCATE'\)/.test(p)
    && /trg_question_subtopic_suggestions_guard/.test(p) && /position\('QF_SUBTOPIC_REQUIRED' IN/.test(p) && /IS DISTINCT FROM 'ssc-gd-constable'/.test(p)
    && !/^\s*(BEGIN|COMMIT)\s*;/im.test(mig.replace(/\$[a-z]*\$[\s\S]*?\$[a-z]*\$/g, ''));
  return { ok, detail: '' };
}
function s10(rb = SRC.rb) {
  const restored = fnDef(rb, PUB_HEAD);
  const restoreAt = rb.indexOf(PUB_HEAD);
  const drops = ['DROP FUNCTION IF EXISTS public.fn_question_subtopic_apply(jsonb, uuid, text);', 'DROP TABLE IF EXISTS public.question_subtopic_suggestions;',
    'DROP FUNCTION IF EXISTS public.fn_question_subtopic_suggestions_guard();', 'DROP FUNCTION IF EXISTS public.fn_question_subtopic_fits(uuid, uuid);',
    'ALTER TABLE public.exams DROP COLUMN IF EXISTS require_subtopic_on_publish;'];
  const ok = restored === PUB_087 && md5(restored || '') === (SRC.mig.match(/<> '([0-9a-f]{32})' THEN\n\s+RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: fn_publish/) || [])[1]
    && drops.every((d) => rb.indexOf(d) > restoreAt) && /^-- ROLLBACK-CHAIN: run first: none$/m.test(rb) && /QUESTION_SUBTOPIC_MAP_164_ROLLBACK_PROOF/.test(rb)
    && !/^\s*(BEGIN|COMMIT)\s*;/im.test(rb);
  return { ok, detail: '' };
}
function s11(allow = SRC.allow) {
  let a;
  try { a = JSON.parse(allow); } catch { return { ok: false, detail: 'allow-list does not parse' }; }
  const e = a.functions['fn_question_subtopic_apply(p_items jsonb, p_actor_id uuid, p_actor_email text)'];
  // + the LATER reviewed raise RBAC-FIX (178: +7 total, +6 client / A, +1 B-service), with its rule line
  const rbac178 = a.rules.some((r) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /.test(r));
  // + RBAC-FIX 179 (+5 total, client / A net +1, B-service +4, anon_or_public +1 for fn_has_permission), with its rule line
  const rbac179 = a.rules.some((r) => /^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /.test(r));
  // + RBAC-RB 180 (+2 total / client / A), with its rule line
  const rbac180 = a.rules.some((r) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(r));
  // + PRIVACY-1 181 (+4 total, client / A +3, B-service +1), with its rule line
  const p181 = a.rules.some((r) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(r));
  // + PAY-1 P1 (182: +3 total, +1 client / A, +1 B-service while both order signatures are listed), with its rule line
  const pay1p1 = a.rules.some((r) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(r));
  const pay1p1a = a.rules.some((r) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(r)); // PAY-1 P1 apply: −1 total / B-service
  // + ONBOARD-1 Phase C (183: +1 total / client / A for fn_save_study_plan), with its rule line
  const ob183 = a.rules.some((r) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(r));
  // + OTP-ATTEMPT-LIMIT (186: +1 total / B-service for fn_otp_attempt), with its rule line
  // + SIGNED-IN-DEVICES (189: +2 total / client / A for fn_my_sessions + fn_sign_out_session), with its rule line
  const si189 = a.rules.some((r) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(r));
  // + MOCK-RULES 2a (193: +1 total / client / A for fn_set_free_limits_enabled), with its rule line
  // + TOPIC-MASTERY-1 (197: +1 total / client / A for fn_topic_status), with its rule line
  const tm197 = a.rules.some((r) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(r));
  const mr193 = a.rules.some((r) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(r));
  const ot186 = a.rules.some((r) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(r));
  const ok = e && e.class === 'B-service' && Array.isArray(e.client) && e.client.length === 0 && e.search_path === '""' && /^QUESTION-SUBTOPIC-MAP \(migration 164/.test(e.reason || '')
    && a.rules.some((r) => /^QUESTION-SUBTOPIC-MAP \(migration 164, owner Step 0 decisions 2026-12-09\): max total raised by exactly 1 and B-service by 1 for fn_question_subtopic_apply /.test(r))
    // + the LATER reviewed raise SECURITY-HARDENING (167, +1 total / B-service for fn_qa_fixture_purge_questions), with its rule line
    && a.max.total === 136 + (a.rules.some((r) => /^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /.test(r)) ? 1 : 0) + (rbac178 ? 7 : 0) + (rbac179 ? 5 : 0) + (rbac180 ? 2 : 0) + (p181 ? 4 : 0) + (pay1p1 ? 3 : 0) - (pay1p1a ? 1 : 0) + (ob183 ? 1 : 0) + (ot186 ? 1 : 0) + (si189 ? 2 : 0) + (mr193 ? 1 : 0) + (tm197 ? 1 : 0) && a.max['B-service'] === 43 + (a.rules.some((r) => /^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /.test(r)) ? 1 : 0) + (rbac178 ? 1 : 0) + (rbac179 ? 4 : 0) + (p181 ? 1 : 0) + (pay1p1 ? 1 : 0) - (pay1p1a ? 1 : 0) + (ot186 ? 1 : 0) && a.max.client_executable_callable === 62 + (rbac178 ? 6 : 0) + (rbac179 ? 1 : 0) + (rbac180 ? 2 : 0) + (p181 ? 3 : 0) + (pay1p1 ? 1 : 0) + (ob183 ? 1 : 0) + (si189 ? 2 : 0) + (mr193 ? 1 : 0) + (tm197 ? 1 : 0) && a.max.A === 62 + (rbac178 ? 6 : 0) + (rbac179 ? 1 : 0) + (rbac180 ? 2 : 0) + (p181 ? 3 : 0) + (pay1p1 ? 1 : 0) + (ob183 ? 1 : 0) + (si189 ? 2 : 0) + (mr193 ? 1 : 0) + (tm197 ? 1 : 0) && a.max.anon_or_public === 10 + (rbac179 ? 1 : 0)
    && !Object.keys(a.functions).some((k) => /fn_question_subtopic_(fits|suggestions_guard)/.test(k))
    && a.functions['fn_publish_question_version(p_version_id uuid, p_actor uuid)']?.class === 'B-service';
  return { ok: Boolean(ok), detail: JSON.stringify({ e, max: a.max }) };
}

// ---------------------------------------------------------------- app checks
function a1(page = SRC.page) {
  const i = page.indexOf('export default async function');
  const body = page.slice(i);
  // RBAC-FIX R-A: the guard names its permission (questions.edit = ROUTE_PERMISSIONS; the Staff preset holds it — A-5)
  const g = body.indexOf('await requireAdminPage({ permission: "questions.edit", path: "/admin/questions/subtopics" })');
  const s = body.indexOf('SubtopicMapService.screen()');
  return { ok: g > 0 && s > g, detail: '' };
}
function a2(actions = SRC.actions) {
  const fns = [...actions.matchAll(/export async function (\w+)\(([^)]*)\) \{\n([\s\S]*?)\n\}/g)];
  const bad = [];
  for (const [, name, args, body] of fns) {
    if (!/^  const __auth = await guardAdminAction\(\{ permission: "questions\.edit" \}\);\n  if \(!__auth\.ok\) return __auth;/.test(body)) bad.push(`${name}: not guarded first`);
    if (/actor/i.test(args)) bad.push(`${name}: takes an actor`);
    if (!/sanitizeActionResult\(/.test(body)) bad.push(`${name}: result not sanitized`);
  }
  return { ok: /^"use server";/.test(actions) && fns.length === 4 && bad.length === 0, detail: bad.join('; ') || `${fns.length} actions` };
}
function a3(svc = SRC.svc) {
  const parts = {
    rpc: /c\.db\.rpc\("fn_question_subtopic_apply", \{ p_items: v\.items, p_actor_id: c\.userId, p_actor_email: c\.userEmail \}\)/.test(svc),
    noQuestionWrite: !/from\("questions"\)\s*\.(update|upsert|insert|delete)\(/.test(svc) && !/subtopic_id:\s*[^,}]+[,}][\s\S]{0,40}\.update\(/.test(svc),
    insertOnly: !/from\("question_subtopic_suggestions"\)\s*\.(update|upsert|delete)\(/.test(svc) && (svc.match(/from\("question_subtopic_suggestions"\)\.insert\(/g) || []).length === 2,
    ai: /const ex = extractJson\(json\);/.test(svc) && /checkSubtopicAiPaste\(ex\.data, \{/.test(svc) && /source: "ai"/.test(svc),
    keyword: /\.filter\(\(s\) => s\.subtopicId && storedSource\(s\.kind\)\)/.test(svc),
    paged: /readAllRows<QuestionRow>\(/.test(svc) && /\.range\(from, to\)/.test(svc),
    guard: /guardAdminAction\(\{ permission: "questions\.edit" \}\)/.test(svc) && /import "server-only";/.test(svc),
  };
  return { ok: Object.values(parts).every(Boolean), detail: JSON.stringify(parts) };
}
function a4(ui = SRC.ui) {
  const ok = !/dangerouslySetInnerHTML|innerHTML/.test(ui) && !/[\u0900-\u097f]/.test(ui) && /data-content-display="" lang=\{q\.language === "hi" \? "hi" : "en"\}/.test(ui)
    && /<span className="block text-fg-secondary">\{p\.evidence\}<\/span>/.test(ui) && /applySubtopicsAction\(items\)/.test(ui) && /^"use client";/.test(ui);
  return { ok, detail: '' };
}

(async () => {
try {
  let r;
  r = p1(); check('P-1 keyword suggester: single (a suggestion) / matched with evidence / ambiguous / none; standard threshold boundaries; deterministic', r.ok, r.detail);
  r = p2(); check('P-2 AI paste checker (untrusted): valid accepted; unknown question / other topic subtopic / extra keys / wrong contract, version, topic / twice → rejected, all or nothing; rationale plain text; the prompt lists the batch ids', r.ok, r.detail);
  r = s1(); check('S-1 preflight: 163 APPLIED, not yet applied, md5 pin = md5 of the 087 publish definition, one ssc-gd-constable, exam_id NOT NULL', r.ok, r.detail);
  r = s2(); check('S-2 fn_publish_question_version = 087 + exactly the QF_SUBTOPIC_REQUIRED block after the row locks (exam flag, subtopic NULL); DEFINER + search_path kept', r.ok, r.detail);
  r = s3(); check('S-3 fn_question_subtopic_apply: DEFINER, search_path \'\', actor, 1..500, strict keys, no duplicates, locks, the fit rule before the write (23514), pending suggestion, one audit row per branch, no dynamic SQL', r.ok, r.detail);
  r = s4(); check('S-4 the suggestions table: CHECKs, one pending per question + source, RLS on, no policy, REVOKE ALL then service_role SELECT + INSERT only', r.ok, r.detail);
  r = s5(); check('S-5 the insert guard: BEFORE INSERT, pending only, the fit rule (SUBTOPIC_NOT_IN_TOPIC 23514), INVOKER', r.ok, r.detail);
  r = s6(); check('S-6 the fit rule: an active SUBTOPIC whose parent is the question\'s topic; INVOKER, STABLE, search_path \'\'', r.ok, r.detail);
  r = s7(); check('S-7 grants: the 3 functions revoked from PUBLIC / anon / authenticated; apply + rule → service_role; no client grant', r.ok, r.detail);
  r = s8(); check('S-8 the flag: NOT NULL DEFAULT false; the data line sets ssc-gd-constable only (exactly 1 row)', r.ok, r.detail);
  r = s9(); check('S-9 the proof covers writer / helpers / table / trigger / publish / flag; no BEGIN / COMMIT', r.ok, r.detail);
  r = s10(); check('S-10 rollback: restores the 087 publish definition byte-exactly (md5 = the pin), then drops writer, table, trigger fn, rule, column; chain none; proof', r.ok, r.detail);
  r = s11(); check('S-11 SECDEF allow-list: the writer B-service, no client, search_path "", rule line (+1 / +1), max 136 / B-service 43; helpers not listed', r.ok, r.detail);
  r = a1(); check('A-1 the page: requireAdminPage({ permission: "questions.edit", path }) before any read', r.ok, r.detail);
  r = a2(); check('A-2 the actions: "use server", each guarded first (questions.edit: Admin + Staff presets), no actor argument, sanitized', r.ok, r.detail);
  r = a3(); check('A-3 the service: the only subtopic write is the apply RPC with the signed-in actor; suggestions insert-only; AI paste through extractJson + the strict checker; keyword rows for single / matched only; paged reads', r.ok, r.detail);
  r = a4(); check('A-4 the screen: evidence as text (no innerHTML), no Devanagari, content displays marked, writes through applySubtopicsAction', r.ok, r.detail);
  // ADMIN-UX-11 (owner D6): Subtopics is not a tab — the Bank's "No subtopic" view opens the same staff page
  check('A-5 staff reach the subtopic review: Bank "No subtopic" → /admin/questions/subtopics (staff guard first), under Questions (staff)',
    /<Link href="\/admin\/questions\/subtopics"/.test(read('components/admin/admin-question-manager.tsx'))
      && /await requireAdminPage\(\{ permission: "questions\.edit", path: "\/admin\/questions\/subtopics" \}\); \/\/ first/.test(read('app/(site)/admin/questions/subtopics/page.tsx'))
      // RBAC-FIX R-A: "staff" = the Staff preset holds the Questions entry's key and the page's key (none owner-only)
      && /label: "Questions", href: "\/admin\/questions", icon: "questions", permission: "questions\.view"/.test(SRC.nav)
      && /\["\/admin\/questions\/subtopics", "questions\.edit"\]/.test(SRC.nav)
      && ((p) => ['questions.view', 'questions.edit'].every((k) => p.presets.staff.permissions.includes(k) && !p.ownerOnly.includes(k)))(require('./lib/rbac-access-fixture.cjs').readPresets(ROOT)));
  {
    const ex = SRC.types.slice(SRC.types.indexOf('      exams: {'), SRC.types.indexOf('Relationships', SRC.types.indexOf('      exams: {')));
    check('A-6 types/database.ts: exams.require_subtopic_on_publish (Row / Insert / Update), the table, the 2 callable functions',
      (ex.match(/\n\s+require_subtopic_on_publish\??: boolean/g) || []).length === 3 && /      question_subtopic_suggestions: \{\n        Row: \{/.test(SRC.types)
        && /fn_question_subtopic_apply: \{\n\s+Args: \{ p_actor_email: string; p_actor_id: string; p_items: Json \}\n\s+Returns: Json/.test(SRC.types)
        && /fn_question_subtopic_fits: \{/.test(SRC.types) && !/fn_question_subtopic_suggestions_guard/.test(SRC.types));
  }
  const g1 = (ci = SRC.ci) => {
    const caps = JSON.parse(SRC.caps);
    const db = ci.slice(ci.indexOf("if: matrix.shard == 'db'"), ci.indexOf("if: matrix.shard == 'dbfree'"))
      // CI-LEAN-2: the db object group runs as two sequential shards — db (live-gates) then dbtail (live-gates-tail)
      + ci.slice(ci.indexOf("if: matrix.shard == 'dbtail'"), ci.indexOf('\n      - name: Orphan-session check', ci.indexOf("if: matrix.shard == 'dbtail'")));
    const L = SRC.live;
    const live = L.indexOf("require('../db/safe-net.cjs')") >= 0 && L.indexOf("require('../db/safe-net.cjs')") < L.indexOf("require('pg')") && /withLiveTransaction\(c, async/.test(L) && /process\.argv\.includes\('--pre'\)/.test(L)
      && ['QSM-0 ', 'QSM-0b ', 'QSM-1 ', 'QSM-2 ', 'QSM-3 ', 'QSM-4 ', 'QSM-5 ', 'QSM-6 ', 'QSM-7 ', 'NC-1 ', 'NC-2 ', 'NC-3 ', 'NC-4 ', 'NC-5 ', 'NC-7 '].every((id) => L.includes(`'${id}`))
      && !/\bCOMMIT\b/.test(L);
    const anchors = SRC.mig.includes("VALUES ('QUESTION_SUBTOPIC_SET',") && SRC.mig.includes('           AND s.is_active);') && SRC.mig.includes("RAISE EXCEPTION 'QF_SUBTOPIC_REQUIRED");
    const own = /\/000164_question_subtopic_map\\\.sql\$\//.test(SRC.e2);
    return {
      ok: /q QUESTION-SUBTOPIC-MAP node scripts\/test_question_subtopic_map\.cjs \|\| fail=1/.test(ci) && /"\$Q QUESTION-SUBTOPIC-MAP-LIVE -- node scripts\/live\/test_question_subtopic_map_live\.cjs"/.test(db)
        && caps.gates && caps.gates['QUESTION-SUBTOPIC-MAP-LIVE'] && /'QUESTION-SUBTOPIC-MAP-LIVE'/.test(SRC.ciScripts) && live && anchors && own,
      detail: JSON.stringify({ live, anchors, own }),
    };
  };
  r = g1(); check('G-1 registered: offline list; QUESTION-SUBTOPIC-MAP-LIVE in the db shard, caps, canonical list; E2 OWN lists 164; the live gate safe-net first, rolled back, --pre, QSM-0..7 + NC-1..5, NC-7, anchors in 164', r.ok, r.detail);

  // ---------------------------------------------------------------- negative controls
  const neg = [
    ['N-1 the publish guard removed → S-2', () => s2(brk(SRC.mig, GUARD_BLOCK, '')).ok],
    ['N-2 a changed md5 pin → S-1', () => s1(brk(SRC.mig, "<> 'eb892c4e4c69ad9fab0a143d8599b9f6'", "<> '00000000000000000000000000000000'")).ok],
    ['N-3 the apply without the fit rule → S-3', () => s3(brk(SRC.mig, 'IF NOT public.fn_question_subtopic_fits(v_qid, v_sub) THEN', 'IF false THEN')).ok],
    ['N-4 the apply without the SET audit row → S-3', () => s3(brk(SRC.mig, "VALUES ('QUESTION_SUBTOPIC_SET',", "VALUES ('QUESTION_SUBTOPIC_OTHER',")).ok],
    ['N-5 UPDATE granted to service_role → S-4', () => s4(brk(SRC.mig, 'GRANT SELECT, INSERT ON TABLE public.question_subtopic_suggestions TO service_role;', 'GRANT SELECT, INSERT, UPDATE ON TABLE public.question_subtopic_suggestions TO service_role;')).ok],
    ['N-6 a policy for authenticated → S-4', () => s4(SRC.mig + '\nCREATE POLICY qss_read ON public.question_subtopic_suggestions FOR SELECT TO authenticated USING (true);\n').ok],
    ['N-7 the insert guard accepting a non-pending row → S-5', () => s5(brk(SRC.mig, "IF NEW.status IS DISTINCT FROM 'pending' OR", "IF false AND NEW.status IS DISTINCT FROM 'pending' OR")).ok],
    ['N-8 the rule without the parent check → S-6', () => s6(brk(SRC.mig, 'JOIN public.canonical_taxonomy_nodes s ON s.parent_id = q.canonical_topic_id', 'JOIN public.canonical_taxonomy_nodes s ON true')).ok],
    ['N-9 the flag set on every exam → S-8', () => s8(brk(SRC.mig, " WHERE slug = 'ssc-gd-constable';\n    GET DIAGNOSTICS", ';\n    GET DIAGNOSTICS')).ok],
    ['N-10 the rollback without the restore → S-10', () => s10(SRC.rb.slice(0, SRC.rb.indexOf(PUB_HEAD)) + SRC.rb.slice(SRC.rb.indexOf('$function$;') + '$function$;'.length)).ok],
    ['N-11 the allow-list max not raised → S-11', () => s11(brk(SRC.allow, '"total": 163', '"total": 162')).ok],
    ['N-12 a looser threshold (ratio 1) → P-1', () => p1(brk(SRC.suggest, 'export const SUGGEST_MIN_LEAD = 1;', 'export const SUGGEST_MIN_LEAD = 0;')).ok],
    ['N-13 the AI checker accepting an unknown question → P-2', () => p2(brk(SRC.ai, '      errors.push({ path: `${p}.question_id`, message: "Not one of this prompt\'s questions (unknown id)." });\n      return;\n', '      accepted.push({ questionId: String(it.question_id), subtopicId: String(it.subtopic_id), rationale: "" });\n      return;\n')).ok],
    ['N-14 the AI checker accepting another topic\'s subtopic → P-2', () => p2(brk(SRC.ai, '? sIds.get(it.subtopic_id.toLowerCase()) : undefined;', '? it.subtopic_id : undefined;')).ok],
    ['N-15 an action without its guard → A-2', () => a2(brk(SRC.actions, 'export async function applySubtopicsAction(items: ApplyItem[]) {\n  const __auth = await guardAdminAction({ permission: "questions.edit" });\n  if (!__auth.ok) return __auth;\n', 'export async function applySubtopicsAction(items: ApplyItem[]) {\n')).ok],
    ['N-16 the service writing questions directly → A-3', () => a3(SRC.svc + '\nexport async function x(db: any) { await db.from("questions").update({ subtopic_id: null }).eq("id", "x"); }\n').ok],
    ['N-17 the screen with dangerouslySetInnerHTML → A-4', () => a4(brk(SRC.ui, '<span className="block text-fg-secondary">{p.evidence}</span>', '<span className="block text-fg-secondary" dangerouslySetInnerHTML={{ __html: p.evidence }} />')).ok],
    ['N-18 not in the offline list → G-1', () => g1(brk(SRC.ci, '          q QUESTION-SUBTOPIC-MAP node scripts/test_question_subtopic_map.cjs || fail=1\n', '')).ok],
    ['N-19 the apply as SECURITY INVOKER → S-3', () => s3(brk(SRC.mig, " RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$\nDECLARE\n    v_item jsonb;", " RETURNS jsonb\n LANGUAGE plpgsql\n SET search_path TO ''\nAS $function$\nDECLARE\n    v_item jsonb;")).ok],
    ['N-20 single-subtopic suggestions applied directly (no pending row) → A-3', () => a3(brk(SRC.svc, '.filter((s) => s.subtopicId && storedSource(s.kind))', '.filter((s) => s.subtopicId && s.kind === "matched")')).ok],
  ];
  for (const [name, run] of neg) {
    let res;
    try { res = await run(); } catch (e) { res = `error: ${e.message}`; }
    check(`${name} FAILS`, res === false, `the check still passed (${res})`);
  }
} catch (e) {
  check('QUESTION-SUBTOPIC-MAP ran', false, e.stack || e.message);
}

console.log(`\nQUESTION-SUBTOPIC-MAP: ${failed === 0 ? `${passed}/${passed} passed` : `${failed} FAILED of ${passed + failed}`}`);
process.exit(failed === 0 ? 0 : 1);
})();
