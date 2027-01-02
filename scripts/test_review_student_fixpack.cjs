#!/usr/bin/env node
/**
 * REVIEW-STUDENT-FIXPACK (owner live test campaign, 17 Dec 2026) — Review, student practice and Mistakes.
 * Offline: the REAL service, rules and components over in-memory doubles (no network, no database).
 *
 *   R-01 F14 every review / publish refusal is plain English ("Already sent for review."), also a raw database refusal
 *   R-02 F14 the panel reads the question again after every change and after a refusal (stage + buttons current)
 *   R-03 F15 reject / publish / bulk confirmations are the shared centred modal (m-auto, showModal = focus trap, Esc closes)
 *   R-04 F16 a admin approves a DRAFT directly (both steps audited); staff cannot; a blocking check stops it before any step
 *   R-05 F16 b key A (admin) = the six checks confirmed + approve + next; the audit row records all six and "key_A"
 *   R-06 F16 c Approve all seen: only this admin's viewed marks of THIS session, < 12 h, newer than the last change;
 *        unseen refused; staff refused; > 50 refused whole; one summary audit row "bulk-approved by <admin>, N items"
 *   R-07 F16 d bulk Publish: only APPROVED publish (a DRAFT / IN_REVIEW is refused); a failure is reported per question;
 *        staff refused; > 50 refused whole; a summary audit row
 *   R-08 F16 e no path publishes without APPROVED; the two bulk actions are admin-only on the server; no approve-all of unseen
 *   R-09 the audit log page hides QF_REVIEW_VIEWED by default (toggle shows them); the dashboard feed never shows them
 *   R-10 F28 no "Hindi version linked" check for a LANGUAGE subject (English Comprehension …); other subjects unchanged
 *   R-11 F18 practice header: "Question n of N" once (left), the running score on the right
 *   R-12 F19 time-sensitive: listed in Mistakes with the tag, never due / Revise first / drilled / Memory Lock due;
 *        the existing exclusions (mocks, practice, Daily 10Q, adaptive, servable predicate) are unchanged
 *   R-13 F21 the Mistakes intro names practice and mock tests
 * Every rule also runs on broken copies (negative controls) and must fail there.
 *
 * Run: node scripts/test_review_student_fixpack.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
/** the rule must fail on each broken copy: [label, file, from, to] */
async function controls(rule, list) {
  for (const [label, file, from, to] of list) {
    const src = read(file);
    assert(src.includes(from), `negative control setup (${label}): "${from.slice(0, 80)}" is not in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.split(from).join(to) });
    } catch (e) {
      if (process.env.GATE_DEBUG) console.log(`    [${label}] ${e.message}`);
      threw = true;
    }
    assert(threw, `negative control did not fire: ${label}`);
  }
  return `${list.length}/${list.length} broken copies caught`;
}
/** a class method of the service: from its name to the closing brace at two-space indent */
function method(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const end = src.indexOf('\n  }\n', i);
  return end < 0 ? null : src.slice(i, end + 4);
}
function body(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
}
/** transpiled once per source text (the doubles re-load the service many times) */
const JS = new Map();
function transpile(rel, src, file) {
  const key = `${rel}\n${src}`;
  if (!JS.has(key)) JS.set(key, ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText);
  return JS.get(key);
}
function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const js = transpile(rel, overrides[rel] ?? read(rel), file);
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      const t = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/') : null;
      if (t === null) return require(id);
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return load(cand);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}
globalThis.fetch = async () => {
  throw new Error('network disabled in this gate');
};
globalThis.WebSocket ??= class {};

const SERVICE = 'services/question-factory/admin-question-factory.service.ts';
const QF_ACTIONS = 'actions/question-factory.actions.ts';
const MESSAGES = 'lib/question-factory/review-messages.ts';
const FAST = 'lib/question-factory/fast-review.ts';
const CHECKS = 'lib/question-factory/auto-checks.ts';
const QUEUE = 'components/admin/questions/review-queue.tsx';
const REVIEW_PAGE = 'app/(site)/admin/questions/review/page.tsx';
const DIALOG = 'components/ui/dialog.tsx';
const PREMIUM = 'services/admin-premium.service.ts';
const PREMIUM_PAGE = 'app/(site)/admin/payments/premium/page.tsx';
const PREMIUM_UI = 'components/admin/premium/admin-premium-manager.tsx';
const DASH = 'lib/admin/dashboard.ts';
const RUNNER = 'components/practice/practice-runner.tsx';
const PRACTICE_COPY = 'content/practice.ts';
const MISTAKES = 'services/mistake.service.ts';
const CARD = 'components/mistakes/mistake-card.tsx';
const HERO = 'components/mistakes/mistake-hero.tsx';
const EXAM_PAGE = 'lib/exams/exam-page-server.ts';
const LOCK = 'lib/memory-lock/server.ts';
const PRACTICE = 'lib/practice/server.ts';
const DAILY = 'services/current-affairs-daily-quiz.service.ts';
const SELECTION = 'services/adaptive/adaptive-selection.service.ts';
const REMEDIATION = 'services/adaptive/adaptive-remediation.service.ts';
const M174 = 'supabase/migrations/20261217000174_past_paper_details.sql';

const NEXT_STUBS = {
  'server-only': {},
  'next/cache': { unstable_cache: (fn) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined },
  'next/headers': { cookies: async () => ({}), headers: async () => new Map() },
};
const SIX = ['correct_key_verified', 'explanation_correct', 'no_ambiguity', 'topic_correct', 'difficulty_sensible', 'provenance_verified'];
const ALL_SIX = Object.fromEntries(SIX.map((k) => [k, true]));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SESSION = uid(900);
const OTHER_SESSION = uid(901);

// ------------------------------------------------------------------------------------------- the database double
/** a tiny PostgREST-like query engine over in-memory tables (eq / neq / in / gte / order / limit / maybeSingle) */
function makeDb(tables, rpcs = {}) {
  let tick = Date.now() - 10 * 60 * 1000;
  const now = () => new Date((tick += 1000)).toISOString();
  const calls = [];
  const from = (table) => {
    const f = [];
    let op = null;
    let lim = null;
    let ord = null;
    const b = {};
    b.select = () => b;
    b.eq = (c, v) => (f.push((r) => r[c] === v), calls.push([table, 'eq', c, v]), b);
    b.neq = (c, v) => (f.push((r) => r[c] !== v), calls.push([table, 'neq', c, v]), b);
    b.in = (c, vs) => (f.push((r) => vs.includes(r[c])), b);
    b.gte = (c, v) => (f.push((r) => String(r[c]) >= String(v)), b);
    b.not = () => b;
    b.ilike = () => b;
    b.order = (c, o) => ((ord = [c, o && o.ascending === false ? -1 : 1]), b);
    b.limit = (n) => ((lim = n), b);
    b.range = () => b;
    b.insert = (row) => {
      op = 'insert';
      const rows = (Array.isArray(row) ? row : [row]).map((r) => ({ created_at: now(), ...r }));
      (tables[table] ??= []).push(...rows);
      calls.push([table, 'insert', rows]);
      return b;
    };
    const answer = () => {
      if (op === 'insert') return { data: null, error: null };
      let rows = (tables[table] ?? []).filter((r) => f.every((p) => p(r)));
      if (ord) rows = [...rows].sort((x, y) => (String(x[ord[0]]) < String(y[ord[0]]) ? -ord[1] : String(x[ord[0]]) > String(y[ord[0]]) ? ord[1] : 0));
      if (lim !== null) rows = rows.slice(0, lim);
      return { data: rows, error: null, count: rows.length };
    };
    b.maybeSingle = async () => {
      const a = answer();
      return { data: a.data ? a.data[0] ?? null : null, error: a.error };
    };
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve(answer()).then(ok, ko);
    return b;
  };
  const rpc = async (name, args) => {
    calls.push(['rpc', name, args]);
    if (rpcs[name]) return rpcs[name](args, { tables, now });
    throw new Error(`unexpected rpc ${name}`);
  };
  return { from, rpc, calls, now, tables };
}

/** the two QF functions as the database enforces them (migration 087 / 174 rules) */
const QF_RPCS = {
  fn_transition_question_version: (a, { tables, now }) => {
    const v = tables.question_versions.find((x) => x.id === a.p_version_id);
    const ok = (v.lifecycle_status === 'DRAFT' && a.p_to === 'IN_REVIEW') || (v.lifecycle_status === 'IN_REVIEW' && ['CHANGES_REQUESTED', 'APPROVED', 'REJECTED'].includes(a.p_to)) || (v.lifecycle_status === 'CHANGES_REQUESTED' && a.p_to === 'DRAFT');
    if (!ok) return { data: null, error: { message: `QF_ILLEGAL_TRANSITION: ${v.lifecycle_status} -> ${a.p_to} is not allowed` } };
    if (a.p_to === 'APPROVED' && !SIX.every((k) => a.p_checklist && a.p_checklist[k] === true)) return { data: null, error: { message: 'QF_CHECKLIST_REQUIRED: checklist item must be confirmed' } };
    v.lifecycle_status = a.p_to;
    const au = tables.question_version_authoring.find((x) => x.version_id === v.id);
    if (au) au.updated_at = now();
    return { data: { success: true }, error: null };
  },
  fn_publish_question_version: (a, { tables }) => {
    const v = tables.question_versions.find((x) => x.id === a.p_version_id);
    if (v.failPublish) return { data: null, error: { message: 'QF_KEY_INVALID: NO_ANSWER (version x)' } };
    if (v.lifecycle_status !== 'APPROVED') return { data: null, error: { message: `QF_ILLEGAL_TRANSITION: only APPROVED can be published` } };
    v.lifecycle_status = 'PUBLISHED';
    return { data: { success: true, superseded_version_id: null }, error: null };
  },
};

/**
 * the REAL service over the double. `versions`: [{ id, lifecycle_status, blocked?, failPublish? }]; the version detail and
 * auto checks are doubles (their own gates are QF1 / studio phase 2); every lifecycle write goes through the rpc double.
 */
function makeService({ role = 'admin', versions = [], marks = [], overrides = {}, requireSecond = false } = {}) {
  const tables = {
    question_versions: versions.map((v) => ({ question_id: `q-${v.id}`, ...v })),
    question_version_authoring: versions.map((v) => ({ version_id: v.id, updated_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() })),
    admin_audit_logs: [...marks],
  };
  const db = makeDb(tables, QF_RPCS);
  const server = { createAdminServerSupabaseClient: () => db, createServerSupabaseClient: async () => db, createPublicServerSupabaseClient: () => db };
  const S = loader({ ...NEXT_STUBS, '@/lib/supabase/server': server, '@/lib/admin/studio-settings': { getAdminStudioSettings: async () => ({ requireSecondReviewer: requireSecond, bilingualExamIds: [] }) } }, overrides)(SERVICE).AdminQuestionFactoryService;
  const userId = role === 'admin' ? 'admin-1' : 'staff-1';
  S.requireAdmin = async () => ({ supabase: db, userId, userEmail: `${role}@courage-library.test`, role });
  S.loadVersionDetail = async (_ctx, id) => {
    const v = tables.question_versions.find((x) => x.id === id);
    return v ? { versionId: id, questionId: v.question_id, lifecycleStatus: v.lifecycle_status, language: 'en', topicId: 't1' } : null;
  };
  S.computeChecks = async (_ctx, d) => {
    const v = tables.question_versions.find((x) => x.id === d.versionId);
    return [{ id: 'answer_key', label: 'Answer key present', ok: !v.blocked, blocking: true, reason: 'No answer key is stored.' }];
  };
  const stage = (id) => tables.question_versions.find((x) => x.id === id).lifecycle_status;
  const audits = (type) => tables.admin_audit_logs.filter((r) => r.action_type === type);
  return { S, db, tables, stage, audits, userId };
}
const markRow = (target, session, created_at, actor = 'admin-1') => ({ actor_id: actor, action_type: 'QF_REVIEW_VIEWED', target_id: target, created_at, new_value: { session } });

// ----------------------------------------------------------------------------------------------------- R-01 F14
async function ruleMessages(overrides = {}) {
  const M = loader({}, overrides)(MESSAGES);
  same(M.reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from: 'IN_REVIEW', to: 'IN_REVIEW' }), 'Already sent for review.', 'IN_REVIEW → IN_REVIEW');
  same(M.reviewErrorMessage('QF_ILLEGAL_TRANSITION', { raw: 'QF_ILLEGAL_TRANSITION: IN_REVIEW -> IN_REVIEW is not allowed' }), 'Already sent for review.', 'the raw database text');
  const stages = ['DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PUBLISHED', 'REJECTED', 'SUPERSEDED'];
  const texts = [];
  for (const from of stages) for (const to of [...stages]) texts.push(M.reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from, to }));
  for (const c of ['QF_CHECKLIST_REQUIRED', 'QF_NOTES_REQUIRED', 'QF_SECOND_REVIEWER_REQUIRED', 'QF_KEY_INVALID', 'QF_VERSION_NOT_FOUND', 'QF_ADMIN_ONLY', 'QF_NOT_VIEWED', 'QF_BATCH_TOO_LARGE', 'QF_ACTOR_REQUIRED', 'SOMETHING_ELSE', null]) texts.push(M.reviewErrorMessage(c));
  texts.push(M.reviewErrorMessage('QF_AUTO_CHECK_FAILED', { raw: 'QF_AUTO_CHECK_FAILED: No answer key is stored.' }));
  for (const t of texts) {
    assert(t && /[.]$/.test(t), `not a sentence: ${t}`);
    assert(!/→|->|\bQF_|\b(IN_REVIEW|CHANGES_REQUESTED|SUPERSEDED|DRAFT|APPROVED|PUBLISHED|REJECTED)\b|is not allowed/.test(t), `not plain English: ${t}`);
  }
  // the service: a second "Send for review" and a database refusal (race) both read "Already sent for review."
  const a = makeService({ versions: [{ id: uid(1), lifecycle_status: 'IN_REVIEW' }], overrides });
  const r1 = await a.S.submitForReview(uid(1));
  assert(!r1.success && r1.errorCode === 'QF_ILLEGAL_TRANSITION' && r1.error === 'Already sent for review.', `second click: ${JSON.stringify(r1)}`);
  const b = makeService({ versions: [{ id: uid(2), lifecycle_status: 'DRAFT' }], overrides });
  b.S.getLifecycle = async () => 'DRAFT'; // read before a parallel click moved it
  b.tables.question_versions[0].lifecycle_status = 'IN_REVIEW';
  const r2 = await b.S.submitForReview(uid(2));
  assert(!r2.success && r2.error === 'Already sent for review.', `database refusal: ${JSON.stringify(r2)}`);
  const c = makeService({ versions: [{ id: uid(3), lifecycle_status: 'DRAFT' }], overrides });
  const r3 = await c.S.publish(uid(3));
  assert(!r3.success && !/APPROVED|current:/.test(r3.error) && /approved question/.test(r3.error), `publish a draft: ${JSON.stringify(r3)}`);
  return `${texts.length} messages`;
}

// ----------------------------------------------------------------------------------------------------- R-02 F14
function ruleRefresh(overrides = {}) {
  const q = overrides[QUEUE] ?? read(QUEUE);
  const run = body(q, 'const run = (id: string');
  assert(run && /if \(err\) \{\s+setActionError\(err\);\s+reload\(id\);/.test(run), 'a refusal does not read the question again');
  const send = body(q, 'const sendForReview = () =>');
  assert(send && /onDecided\(id, "IN_REVIEW", "Sent for review\."\);\s+reload\(id\);/.test(send), 'Send for review does not read the question again');
  const save = body(q, 'const saveEdit = ');
  assert(save && (save.match(/reload\(id\);/g) || []).length === 2 && !/qfGetFocusItemAction/.test(save), 'an edit does not read the question again through reload');
  const rl = body(q, 'const reload = useCallback(');
  assert(rl && /getItem\(id\)/.test(rl) && /openRef\.current !== id/.test(rl) && /setChecklist\(\{\}\)/.test(rl), 'reload: not the guarded read of the open version');
  // CHANGES_REQUESTED → IN_REVIEW is not a database transition: no Send for review button there
  const foot = q.slice(q.indexOf('footer={'), q.indexOf('      }\n    >', q.indexOf('footer={')));
  assert(!/\(status === "DRAFT" \|\| status === "CHANGES_REQUESTED"\) && \(\s*<button type="button" onClick=\{sendForReview\}/.test(foot), 'Send for review is offered for a question waiting for changes');
}

// ----------------------------------------------------------------------------------------------------- R-03 F15
function ruleDialogs(overrides = {}) {
  const q = overrides[QUEUE] ?? read(QUEUE);
  const dlg = overrides[DIALOG] ?? read(DIALOG);
  assert(!/<dialog\b/.test(q), 'a bare <dialog> in the review queue (no centring margin)');
  assert((q.match(/<Dialog\b/g) || []).length === 4, `expected 4 shared modals (reject, publish, bulk reject, fast review), found ${(q.match(/<Dialog\b/g) || []).length}`);
  assert(/<Dialog open=\{dialog === "reject"\}/.test(q) && /open=\{dialog === "publish"\}/.test(q) && /<Dialog open=\{bulkOpen\}/.test(q) && /open=\{fast !== null\}/.test(q), 'a confirmation is not a shared modal');
  assert(/title="Publish this question\?"/.test(q), 'the publish modal lost its title');
  assert(/variant === "modal" && "m-auto/.test(dlg), 'the shared modal is not centred (m-auto)');
  assert(/d\.showModal\(\)/.test(dlg), 'the shared modal is not modal (showModal = focus trap, inert background)');
  assert(/addEventListener\("cancel", onCancel\)/.test(dlg) && /if \(dismissible\) onOpenChange\(false\)/.test(dlg), 'Esc does not close the shared modal');
  assert(/returnTo\.current\?\.focus\?\.\(\)/.test(dlg), 'focus does not return to the opener');
}

// ------------------------------------------------------------------------------------------------- R-04 F16 a
async function ruleDirectApprove(overrides = {}) {
  const a = makeService({ versions: [{ id: uid(10), lifecycle_status: 'DRAFT' }], overrides });
  const r = await a.S.approve(uid(10), ALL_SIX);
  assert(r.success && a.stage(uid(10)) === 'APPROVED', `admin direct approve: ${JSON.stringify(r)} → ${a.stage(uid(10))}`);
  same(a.tables.admin_audit_logs.map((x) => x.action_type), ['QF_TRANSITION_IN_REVIEW', 'QF_TRANSITION_APPROVED'], 'both steps audited');
  const ap = a.audits('QF_TRANSITION_APPROVED')[0];
  assert(ap.new_value.direct_approve === true && JSON.stringify(ap.new_value.checklist) === JSON.stringify(ALL_SIX), `approval audit: ${JSON.stringify(ap.new_value)}`);
  const s = makeService({ role: 'staff', versions: [{ id: uid(11), lifecycle_status: 'DRAFT' }], overrides });
  const rs = await s.S.approve(uid(11), ALL_SIX);
  assert(!rs.success && s.stage(uid(11)) === 'DRAFT' && rs.error === 'Send this question for review first.', `staff direct approve: ${JSON.stringify(rs)} → ${s.stage(uid(11))}`);
  assert(!s.db.calls.some((c) => c[0] === 'rpc'), 'staff: a lifecycle write was attempted');
  const blocked = makeService({ versions: [{ id: uid(12), lifecycle_status: 'DRAFT', blocked: true }], overrides });
  const rb = await blocked.S.approve(uid(12), ALL_SIX);
  assert(!rb.success && rb.errorCode === 'QF_AUTO_CHECK_FAILED' && blocked.stage(uid(12)) === 'DRAFT' && !blocked.db.calls.some((c) => c[0] === 'rpc'), `blocked draft: ${JSON.stringify(rb)} → ${blocked.stage(uid(12))}`);
  const half = makeService({ versions: [{ id: uid(13), lifecycle_status: 'DRAFT' }], overrides });
  const rh = await half.S.approve(uid(13), { ...ALL_SIX, provenance_verified: false });
  assert(!rh.success && rh.errorCode === 'QF_CHECKLIST_REQUIRED' && half.stage(uid(13)) === 'DRAFT', 'five of six checks approved a draft');
}

// ------------------------------------------------------------------------------------------------- R-05 F16 b
async function ruleKeyA(overrides = {}) {
  const a = makeService({ versions: [{ id: uid(20), lifecycle_status: 'IN_REVIEW' }], overrides });
  const r = await a.S.approve(uid(20), ALL_SIX, undefined, 'key_A');
  assert(r.success, `key A approve: ${JSON.stringify(r)}`);
  const row = a.audits('QF_TRANSITION_APPROVED')[0];
  assert(row && row.new_value.via === 'key_A' && SIX.every((k) => row.new_value.checklist[k] === true), `the audit row does not record the six checks + key_A: ${JSON.stringify(row && row.new_value)}`);
  const q = overrides[QUEUE] ?? read(QUEUE);
  const onKey = q.slice(q.indexOf('const onKey = (e: KeyboardEvent)'), q.indexOf('window.addEventListener("keydown", onKey);'));
  assert(/if \(k === "a"\) \{\s+e\.preventDefault\(\);\s+if \(isAdmin\) confirmAllAndApprove\(\);\s+else approve\(\);/.test(onKey), 'key A: not "admin = confirm all + approve, staff = the ticked approve"');
  assert(/k === "r" && item && status === "IN_REVIEW"/.test(onKey) && /k === "j"[\s\S]*onMove\(1\)/.test(onKey) && /k === "k"[\s\S]*onMove\(-1\)/.test(onKey), 'keys J / K / R changed');
  const all = body(q, 'const confirmAllAndApprove = () =>');
  assert(all && /!isAdmin/.test(all) && /blocking\.length > 0/.test(all) && /setChecklist\(confirmed\)/.test(all) && /sendApproval\(versionId, confirmed, "key_A"\)/.test(all), 'confirmAllAndApprove: not admin-only / not blocked by a failed check / the six not shown ticked / not key_A');
  const ap = body(q, 'const approve = () =>');
  assert(ap && /!canApprove/.test(ap) && /checklist\[i\.id\] === true/.test(ap) && /"button"/.test(ap), 'the button approve no longer sends the ticked list');
  assert(/useState<Partial<QuestionReviewChecklist>>\(\{\}\)/.test(q), 'the checklist does not start empty');
  // the six stay visible wherever the question can be approved
  assert(/\{approvable && \(\s+<fieldset/.test(q) && /QF_REVIEW_CHECKLIST_ITEMS\.map\(\(c\) =>/.test(q), 'the six checkboxes are not shown');
}

// ------------------------------------------------------------------------------------------------- R-06 F16 c
async function ruleApproveSeen(overrides = {}) {
  const recent = (min) => new Date(Date.now() - min * 60 * 1000).toISOString();
  // the pure rule (the service also asks the database for marks of the last 12 hours only)
  const F = loader({}, overrides)(FAST);
  const mk = (min, session = SESSION, target = uid(1)) => ({ target_id: target, created_at: recent(min), new_value: { session } });
  assert(F.seenInSession([mk(5)], uid(1), SESSION, recent(10)) === true, 'a fresh mark after the last change is not seen');
  assert(F.seenInSession([mk(13 * 60)], uid(1), SESSION, null) === false, 'a 13-hour-old mark counts');
  assert(F.seenInSession([mk(5)], uid(1), SESSION, recent(1)) === false, 'a mark older than the last change counts');
  assert(F.seenInSession([mk(5, OTHER_SESSION)], uid(1), SESSION, null) === false, 'another session\'s mark counts');
  assert(F.seenInSession([mk(5, SESSION, uid(2))], uid(1), SESSION, null) === false, 'another question\'s mark counts');
  assert(F.seenInSession([mk(5)], uid(1), 'x', null) === false, 'no session id counts');
  const v = (n, stage, extra = {}) => ({ id: uid(n), lifecycle_status: stage, ...extra });
  const a = makeService({
    versions: [v(30, 'DRAFT'), v(31, 'IN_REVIEW'), v(32, 'IN_REVIEW'), v(33, 'IN_REVIEW'), v(34, 'IN_REVIEW'), v(35, 'IN_REVIEW'), v(36, 'IN_REVIEW', { blocked: true })],
    marks: [markRow(uid(33), OTHER_SESSION, recent(5)), markRow(uid(34), SESSION, recent(13 * 60)), markRow(uid(35), SESSION, recent(5), 'admin-2')],
    overrides,
  });
  // the server writes the marks when the panel loads a question (this admin, this session)
  for (const n of [30, 31, 36]) assert((await a.S.getFocusItem(uid(n), SESSION)).success, 'focus read failed');
  const written = a.audits('QF_REVIEW_VIEWED').filter((r) => r.actor_id === 'admin-1' && r.new_value.session === SESSION && [30, 31, 36].map(uid).includes(r.target_id));
  assert(written.length === 3, `getFocusItem did not write the viewed marks (${written.length})`);
  // 32 never opened; 33 another session; 34 a 13-hour-old mark; 35 another admin's mark; 36 seen but a blocking check fails
  const ids = [30, 31, 32, 33, 34, 35, 36].map(uid);
  const r = await a.S.approveAllSeen(ids, SESSION);
  assert(r.success, `approveAllSeen: ${JSON.stringify(r)}`);
  same(r.data.done.sort(), [uid(30), uid(31)], 'approved');
  same(r.data.failed.map((f) => f.id).sort(), [uid(32), uid(33), uid(34), uid(35), uid(36)], 'refused');
  for (const n of [32, 33, 34, 35]) {
    assert(a.stage(uid(n)) === 'IN_REVIEW', `unseen ${n} changed to ${a.stage(uid(n))}`);
    assert(r.data.failed.find((f) => f.id === uid(n)).message === 'Not opened in this review session. Open it in the review panel first.', `unseen ${n}: wrong reason`);
  }
  assert(a.stage(uid(30)) === 'APPROVED' && a.stage(uid(31)) === 'APPROVED' && a.stage(uid(36)) === 'IN_REVIEW', 'stages after the run');
  for (const row of a.audits('QF_TRANSITION_APPROVED')) assert(SIX.every((k) => row.new_value.checklist[k] === true) && row.new_value.via === 'approve_all_seen', `approval audit: ${JSON.stringify(row.new_value)}`);
  const sum = a.audits('QF_BULK_APPROVED_SEEN');
  assert(sum.length === 1 && sum[0].reason === 'bulk-approved by admin@courage-library.test, 2 items' && sum[0].actor_id === 'admin-1', `summary audit row: ${JSON.stringify(sum)}`);
  // a mark older than the question's last change does not count
  const e = makeService({ versions: [v(40, 'IN_REVIEW')], overrides });
  await e.S.getFocusItem(uid(40), SESSION);
  e.tables.question_version_authoring[0].updated_at = e.db.now(); // edited after it was opened
  const re = await e.S.approveAllSeen([uid(40)], SESSION);
  assert(re.success && re.data.done.length === 0 && e.stage(uid(40)) === 'IN_REVIEW', 'a question changed after it was opened was approved');
  // staff: refused whole, no mark is ever written for staff
  const s = makeService({ role: 'staff', versions: [v(41, 'IN_REVIEW')], overrides });
  await s.S.getFocusItem(uid(41), SESSION);
  assert(s.audits('QF_REVIEW_VIEWED').length === 0, 'a staff viewed mark was written');
  const rs = await s.S.approveAllSeen([uid(41)], SESSION);
  assert(!rs.success && rs.errorCode === 'QF_ADMIN_ONLY' && s.stage(uid(41)) === 'IN_REVIEW', `staff: ${JSON.stringify(rs)}`);
  // 51 → refused whole (nothing approved), 50 → accepted
  const many = Array.from({ length: 51 }, (_, i) => v(100 + i, 'IN_REVIEW'));
  const big = makeService({ versions: many, overrides });
  for (const x of many) await big.S.getFocusItem(x.id, SESSION);
  const r51 = await big.S.approveAllSeen(many.map((x) => x.id), SESSION);
  assert(!r51.success && r51.errorCode === 'QF_BATCH_TOO_LARGE' && many.every((x) => big.stage(x.id) === 'IN_REVIEW'), `51: ${JSON.stringify(r51).slice(0, 200)}`);
  const r50 = await big.S.approveAllSeen(many.slice(0, 50).map((x) => x.id), SESSION);
  assert(r50.success && r50.data.done.length === 50, `50: ${JSON.stringify(r50).slice(0, 200)}`);
  // no session id → nothing
  const n = makeService({ versions: [v(42, 'IN_REVIEW')], overrides });
  await n.S.getFocusItem(uid(42), SESSION);
  const rn = await n.S.approveAllSeen([uid(42)], 'not-a-session');
  assert(!rn.success && n.stage(uid(42)) === 'IN_REVIEW', 'approved without a session id');
}

// ------------------------------------------------------------------------------------------------- R-07 F16 d
async function ruleBulkPublish(overrides = {}) {
  const v = (n, stage, extra = {}) => ({ id: uid(n), lifecycle_status: stage, ...extra });
  const a = makeService({ versions: [v(50, 'APPROVED'), v(51, 'DRAFT'), v(52, 'IN_REVIEW'), v(53, 'APPROVED'), v(54, 'APPROVED', { failPublish: true }), v(55, 'PUBLISHED')], overrides });
  const r = await a.S.bulkPublish([50, 51, 52, 53, 54, 55].map(uid));
  assert(r.success, `bulkPublish: ${JSON.stringify(r)}`);
  same(r.data.done.sort(), [uid(50), uid(53)], 'published');
  same(r.data.failed.map((f) => f.id).sort(), [uid(51), uid(52), uid(54), uid(55)], 'refused');
  assert(a.stage(uid(51)) === 'DRAFT' && a.stage(uid(52)) === 'IN_REVIEW' && a.stage(uid(54)) === 'APPROVED', 'a refused question changed');
  const pubCalls = a.db.calls.filter((c) => c[0] === 'rpc' && c[1] === 'fn_publish_question_version').map((c) => c[2].p_version_id);
  same(pubCalls.sort(), [uid(50), uid(53), uid(54)], 'the publish function was called for a question that is not APPROVED');
  assert(/answer key/.test(r.data.failed.find((f) => f.id === uid(54)).message), 'a database failure is not reported for its question');
  assert(/approved question/.test(r.data.failed.find((f) => f.id === uid(51)).message), 'a draft refusal is not plain');
  const sum = a.audits('QF_BULK_PUBLISH');
  assert(sum.length === 1 && sum[0].reason === 'bulk-published by admin@courage-library.test, 2 items', `summary audit row: ${JSON.stringify(sum)}`);
  assert(a.audits('QF_PUBLISH').length === 2 && a.audits('QF_PUBLISH').every((x) => x.new_value.via === 'bulk_publish'), 'each publish is not audited');
  const s = makeService({ role: 'staff', versions: [v(56, 'APPROVED')], overrides });
  const rs = await s.S.bulkPublish([uid(56)]);
  assert(!rs.success && rs.errorCode === 'QF_ADMIN_ONLY' && s.stage(uid(56)) === 'APPROVED', `staff: ${JSON.stringify(rs)}`);
  const many = Array.from({ length: 51 }, (_, i) => v(200 + i, 'APPROVED'));
  const big = makeService({ versions: many, overrides });
  const r51 = await big.S.bulkPublish(many.map((x) => x.id));
  assert(!r51.success && r51.errorCode === 'QF_BATCH_TOO_LARGE' && many.every((x) => big.stage(x.id) === 'APPROVED'), '51 were not refused whole');
  // the second-reviewer rule applies to bulk publish too
  const second = makeService({ versions: [v(57, 'APPROVED')], requireSecond: true, marks: [{ actor_id: 'admin-1', action_type: 'QF_TRANSITION_APPROVED', target_id: uid(57), created_at: new Date().toISOString() }], overrides });
  const r2 = await second.S.bulkPublish([uid(57)]);
  assert(r2.success && r2.data.done.length === 0 && second.stage(uid(57)) === 'APPROVED', 'self-approved published in bulk with the second-reviewer rule on');
}

// ------------------------------------------------------------------------------------------------- R-08 F16 e
function ruleNoBlindPath(overrides = {}) {
  const svc = overrides[SERVICE] ?? read(SERVICE);
  assert((svc.match(/rpc\('fn_publish_question_version'/g) || []).length === 1, 'more than one call of the publish function');
  const pin = method(svc, 'private static async publishIn(');
  assert(pin && /if \(from !== 'APPROVED'\) \{\s+return fail\('QF_ILLEGAL_TRANSITION'/.test(pin) && pin.indexOf("from !== 'APPROVED'") < pin.indexOf("rpc('fn_publish_question_version'"), 'publishIn does not refuse a non-APPROVED version before the publish function');
  for (const fn of ['static async approveAllSeen(', 'static async bulkPublish(']) {
    const b = method(svc, fn);
    assert(b && /if \(ctx\.role !== 'admin'\) return fail\('QF_ADMIN_ONLY'/.test(b), `${fn} is not admin-only on the server`);
    assert(/const ids = batchIds\(versionIds\);\s+if \(!ids\) return fail\('QF_BATCH_TOO_LARGE'/.test(b), `${fn}: no cap of 50`);
  }
  const seen = method(svc, 'static async approveAllSeen(');
  assert(/seenInSession\(marks, id, reviewSessionId/.test(seen) && /\.eq\('actor_id', ctx\.userId\)/.test(seen) && /\.eq\('action_type', REVIEW_VIEWED_ACTION\)/.test(seen), 'Approve all seen does not check this admin\'s own viewed marks');
  const focus = method(svc, 'static async getFocusItem(');
  assert(/ctx\.role === 'admin' && isReviewSessionId\(reviewSessionId\)/.test(focus), 'the viewed mark is not admin + session only');
  const acts = overrides[QF_ACTIONS] ?? read(QF_ACTIONS);
  for (const fn of ['qfApproveAllSeenAction', 'qfBulkPublishAction']) {
    const b = body(acts, `export async function ${fn}`);
    // RBAC-FIX R-A: the guard names its permission; admin only = questions.bulk_publish, a key the Staff preset lacks
    assert(b && /const __auth = await guardAdminAction\(\{ permission: "questions\.bulk_publish" \}\);\n\s+if \(!__auth\.ok\) return __auth;/.test(b), `${fn}: not guarded admin-only (no allowStaff)`);
  }
  const approveFns = [...svc.matchAll(/static (?:async )?(\w*[Aa]pprove\w*)\(/g)].map((m) => m[1]).sort();
  // PASSAGE-GROUPS P1 (owner OK needed: named in the report): approveSet = the whole passage set, the same checks + the passage check
  same(approveFns, ['approve', 'approveAllSeen', 'approveIn', 'approveSet', 'approverOf'], 'approve paths in the service');
  const setMove = method(svc, 'private static async transitionSetIn(');
  assert(setMove && /if \(to === 'APPROVED'\) \{\s+const missing = \[PASSAGE_SET_CHECK, \.\.\.QF_REVIEW_CHECKLIST_ITEMS\]\.filter\(\(i\) => checklist\?\.\[i\.id\] !== true\);\s+if \(!checklist \|\| missing\.length > 0\) return fail\('QF_CHECKLIST_REQUIRED'/.test(setMove), 'a set is approved without every check ticked');
  assert(/if \(set\.blocking\.length\) return fail\('QF_AUTO_CHECK_FAILED'/.test(setMove) && setMove.indexOf('set.blocking.length') < setMove.indexOf("rpc('fn_transition_passage_set'"), 'a set is approved past a failed blocking auto check');
  const setApprove = method(svc, 'static approveSet(');
  assert(setApprove && setApprove.indexOf("fail('QF_CHECKLIST_REQUIRED'") > 0 && setApprove.indexOf("fail('QF_CHECKLIST_REQUIRED'") < setApprove.indexOf("'IN_REVIEW'"), 'the direct approve of a draft set skips the checks');
  assert((svc.match(/rpc\('fn_publish_passage_set'/g) || []).length === 1, 'more than one call of the set publish function');
  const setPublish = method(svc, 'static publishSet(');
  assert(setPublish && /if \(from !== 'APPROVED'\) return fail\('QF_ILLEGAL_TRANSITION'/.test(setPublish) && setPublish.indexOf("from !== 'APPROVED'") < setPublish.indexOf("rpc('fn_publish_passage_set'"), 'publishSet does not refuse a set that is not APPROVED before the publish function');
  assert(/requireSecondReviewer\) return fail\('QF_SECOND_REVIEWER_REQUIRED'/.test(setPublish), 'publishSet skips the second-reviewer rule');
  const rsfP = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
  assert(rsfP.all.includes('questions.bulk_publish') && !rsfP.presets.staff.permissions.includes('questions.bulk_publish'), 'the Staff preset must lack questions.bulk_publish');
  // the service's internal 'admin' label comes from that permission, never from a role (RBAC-FIX R-A)
  assert(/role: auth\.can\('questions\.bulk_publish'\) \? 'admin' : 'staff'/.test(svc), 'the service does not derive the admin-only review paths from questions.bulk_publish');
  const actionNames = [...acts.matchAll(/export async function (\w+)/g)].map((m) => m[1]).filter((n) => /approve|publish/i.test(n)).sort();
  same(actionNames, ['qfApproveAction', 'qfApproveAllSeenAction', 'qfApproveSetAction', 'qfBulkPublishAction', 'qfPublishAction', 'qfPublishSetAction'], 'approve / publish actions');
  for (const [fn, perm] of [['qfApproveSetAction', 'questions.review'], ['qfPublishSetAction', 'questions.publish']]) {
    const b = body(acts, `export async function ${fn}`);
    assert(b && new RegExp(`^export async function ${fn}\\([^)]*\\) \\{\\n\\s+const __auth = await guardAdminAction\\(\\{ permission: "${perm.replace('.', '\\.')}" \\}\\);\\n\\s+if \\(!__auth\\.ok\\) return __auth;`).test(b), `${fn}: not guarded first with ${perm}`);
  }
  const q = overrides[QUEUE] ?? read(QUEUE);
  assert(!/Approve all(?! seen)|approveAll\b|Approve selected|approveSelected/i.test(q.replace(/Approve all seen/g, '')), 'an approve-all of unseen questions in the review page');
  const F = loader({}, overrides)(FAST);
  assert(F.FAST_REVIEW_MAX === 50 && F.VIEW_MARK_MAX_AGE_MS === 12 * 60 * 60 * 1000 && F.REVIEW_VIEWED_ACTION === 'QF_REVIEW_VIEWED', 'fast review constants');
  assert(F.batchIds(Array.from({ length: 51 }, (_, i) => uid(i))) === null && F.batchIds(Array.from({ length: 50 }, (_, i) => uid(i))).length === 50, 'batchIds cap');
  const page = read(REVIEW_PAGE);
  assert(/isAdmin=\{viewer\.can\("questions\.bulk_publish"\)\}/.test(page), 'the review page does not pass the role'); // RBAC-FIX R-A: from the permission
}

// ------------------------------------------------------------------------------------------------------- R-09
async function ruleAuditHidden(overrides = {}) {
  const run = async (params) => {
    const calls = [];
    const qb = {};
    for (const m of ['select', 'order', 'range', 'ilike']) qb[m] = () => qb;
    qb.eq = (c, v) => (calls.push(['eq', c, v]), qb);
    qb.neq = (c, v) => (calls.push(['neq', c, v]), qb);
    qb.then = (ok) => Promise.resolve({ data: [], count: 0, error: null }).then(ok);
    const sb = { from: (t) => (calls.push(['from', t]), qb) };
    const P = loader({ ...NEXT_STUBS, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => sb, createServerSupabaseClient: async () => sb } }, overrides)(PREMIUM).AdminPremiumService;
    await P.listAuditLogs(params);
    return calls;
  };
  const hidden = await run({ limit: 10 });
  assert(hidden.some((c) => c[0] === 'neq' && c[1] === 'action_type' && c[2] === 'QF_REVIEW_VIEWED'), 'the default list shows the viewed marks');
  const shown = await run({ limit: 10, includeReviewViews: true });
  assert(!shown.some((c) => c[0] === 'neq'), 'the toggle does not show the viewed marks');
  const typed = await run({ actionType: 'QF_REVIEW_VIEWED' });
  assert(typed.some((c) => c[0] === 'eq' && c[2] === 'QF_REVIEW_VIEWED') && !typed.some((c) => c[0] === 'neq'), 'a filter on the viewed action type is hidden again');
  const prem = overrides[PREMIUM] ?? read(PREMIUM);
  assert(/this\.listAuditLogs\(\{ limit: 10, includeReviewViews: opts\.includeReviewViews === true \}\)/.test(prem), 'the overview does not pass the toggle');
  const page = overrides[PREMIUM_PAGE] ?? read(PREMIUM_PAGE);
  assert(/auditViews === "1"/.test(page) && /getPremiumAdminOverview\(\{ includeReviewViews: showReviewViews \}\)/.test(page), 'the page has no toggle parameter');
  const ui = overrides[PREMIUM_UI] ?? read(PREMIUM_UI);
  assert(/showReviewViews = false,/.test(ui) && /"Show question views"/.test(ui) && /"Hide question views"/.test(ui) && /auditViews=1/.test(ui), 'the explorer has no show / hide toggle (hidden by default)');
  const dash = overrides[DASH] ?? read(DASH);
  // RBAC-FIX R-A: the dashboard feed also excludes team changes (TEAM_%: the Owner's Activity tab only)
  assert(/await q\.not\("actor_email", "like", "gate:%"\)\.not\("actor_id", "is", null\)\.neq\("action_type", REVIEW_VIEWED_ACTION\)\.not\("action_type", "like", "TEAM\\\\_%"\)\.order\(/.test(dash), 'the dashboard feed shows the viewed marks');
}

// ------------------------------------------------------------------------------------------------- R-10 F28
async function ruleLanguageSubject(overrides = {}) {
  const C = loader({}, overrides)(CHECKS);
  const base = { correctKey: 'A', optionKeys: ['A', 'B', 'C', 'D'], explanationMd: 'x'.repeat(40), topicId: 't', topicName: 'T', difficulty: 'easy', language: 'en', hasOtherLanguage: false, duplicateCount: 0 };
  const ids = (i) => C.computeAutoChecks(i).map((c) => c.id);
  assert(!ids({ ...base, languageSubject: true }).includes('hindi_linked'), 'the Hindi check is shown for a LANGUAGE subject');
  assert(!ids({ ...base, languageSubject: true, bilingualRequired: true }).includes('hindi_linked'), 'a bilingual exam brings the Hindi check back for a LANGUAGE subject');
  assert(C.blockingFailures(C.computeAutoChecks({ ...base, languageSubject: true, bilingualRequired: true })).length === 0, 'a LANGUAGE subject question is blocked for missing Hindi');
  same(ids(base), ['answer_key', 'explanation', 'topic_mapped', 'hindi_linked', 'no_duplicate', 'difficulty_set'], 'other subjects');
  // the service reads the subject's type through root_subject_id
  const nodes = [{ id: 'topic-en', root_subject_id: 'subj-en', subject_type: null }, { id: 'subj-en', root_subject_id: null, subject_type: 'LANGUAGE' }, { id: 'topic-gk', root_subject_id: 'subj-gk', subject_type: null }, { id: 'subj-gk', root_subject_id: null, subject_type: 'GK_GA' }];
  const a = makeService({ overrides });
  a.tables.canonical_taxonomy_nodes = nodes;
  const ctx = { supabase: a.db };
  assert((await a.S.isLanguageSubject(ctx, 'topic-en')) === true, 'English Comprehension topic not seen as LANGUAGE');
  assert((await a.S.isLanguageSubject(ctx, 'topic-gk')) === false && (await a.S.isLanguageSubject(ctx, null)) === false, 'a GK topic / no topic seen as LANGUAGE');
  const svc = overrides[SERVICE] ?? read(SERVICE);
  assert(/languageSubject: await this\.isLanguageSubject\(ctx, detail\.topicId\),/.test(svc), 'computeChecks does not pass the LANGUAGE subject');
}

// ------------------------------------------------------------------------------------------------- R-11 F18
function rulePracticeHeader(overrides = {}) {
  const r = overrides[RUNNER] ?? read(RUNNER);
  // UI-3 (re-pointed, rule kept): the shared player's meta line — the number once on the left, the running score on the
  // right (+ the per-question clock); the progress dots say only "So far: n right, …" (never the number a second time)
  const block = r.slice(r.indexOf('data-practice-progress=""'), r.indexOf('</div>', r.indexOf('<ProgressDots', r.indexOf('data-practice-progress=""'))));
  assert(block.length > 0 && /<ProgressDots /.test(block), 'no practice progress block');
  assert(/<p className=\{a\.meta\}>\s*<span>\{C\.progress\(index \+ 1, questions\.length\)\}<\/span>/.test(block), 'the question number is not on the left');
  assert(/data-practice-score="">\{C\.scoreSoFar\(correct\)\}/.test(block) && /const correct = questions\.filter\(\(x\) => results\[x\.questionId\]\?\.isCorrect\)\.length;/.test(r), 'the right side is not the running score');
  assert(/<ProgressDots states=\{questions\.map\(\(x\) => dot\(x\)\)\} current=\{index\} \/>/.test(block) && !/label=/.test(block.slice(block.indexOf('<ProgressDots'))), 'the dots say the question number a second time');
  const copy = loader({}, overrides)(PRACTICE_COPY);
  const C = (copy.PRACTICE_COPY || copy.default || copy).runner;
  assert(C && C.scoreSoFar(1) === '1 correct' && C.scoreSoFar(0) === '0 correct' && C.progress(1, 3) === 'Question 1 of 3', 'the copy');
}

// ------------------------------------------------------------------------------------------------- R-12 F19
async function ruleTimeSensitive(overrides = {}) {
  const m = overrides[MISTAKES] ?? read(MISTAKES);
  // the read: one flag, service role, chunks of 200
  const reads = [];
  const qb = (ids) => ({ data: ids.filter((x) => x.startsWith('ts')).map((id) => ({ id })), error: null });
  const sb = {
    from: (t) => {
      let ids = [];
      let flag = null;
      const b = { select: () => b, in: (c, v) => ((ids = v), b), eq: (c, v) => ((flag = [c, v]), b) };
      b.then = (ok) => (reads.push([t, ids.length, flag]), Promise.resolve(qb(ids)).then(ok));
      return b;
    },
  };
  const M = loader({ ...NEXT_STUBS, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => sb, createServerSupabaseClient: async () => sb } }, overrides)(MISTAKES);
  const ids = [...Array.from({ length: 250 }, (_, i) => `q${i}`), 'ts1', 'ts2', 'ts1'];
  const got = await M.timeSensitiveQuestionIds(ids);
  same([...got].sort(), ['ts1', 'ts2'], 'time-sensitive ids');
  assert(reads.length === 2 && reads.every((r) => r[0] === 'questions' && r[1] <= 200 && r[2][0] === 'time_sensitive' && r[2][1] === true), `reads: ${JSON.stringify(reads)}`);
  // due counts, high priority, Revise these first
  const health = method(m, 'static async getRevisionHealthIntelligence(');
  assert(/const timeSensitive = await timeSensitiveQuestionIds\(vaultRows\.map\(\(r\) => r\.question_id\)\);/.test(health), 'revision health does not read the flag');
  assert(/if \(!isTimeSensitive && \(dueRes\.dueState === "DUE_NOW" \|\| dueRes\.dueState === "DUE_REFRESH"\)\) \{\s+dueForRevisionCount\+\+;/.test(health), 'a time-sensitive question is counted as due');
  assert(/if \(!isTimeSensitive && \(mpi >= 0\.65 \|\| dueRes\.dueState === "DUE_NOW"\)\) \{\s+highPriorityCount\+\+;/.test(health), 'a time-sensitive question is counted as high priority');
  assert(/if \(!isTimeSensitive\) \{\s+scoredItems\.push\(/.test(health), 'a time-sensitive question can be in "Revise these first"');
  // the list: tagged; never in the due / high-priority views
  const list = method(m, 'static async getPaginatedMistakesList(');
  assert(/timeSensitive: timeSensitive\.has\(r\.question_id\),/.test(list), 'the list does not carry the tag');
  assert(/!item\.timeSensitive && \(item\.dueState === "DUE_NOW" \|\| item\.dueState === "DUE_REFRESH"\)/.test(list) && /!item\.timeSensitive && \(\(item\.mpi/.test(list), 'a time-sensitive question shows in the due / high-priority list views');
  // drills (server): the candidates leave them out; the database function refuses them too (174)
  const drill = method(m, 'static async generateMistakeDrill(');
  assert(/questions\(time_sensitive\)"\)/.test(drill) && /const candidateMistakes = queriedMistakes\.filter\(\(m: \{ questions\?: unknown \}\) => !isTimeSensitiveRow\(m\)\);/.test(drill) && drill.indexOf('isTimeSensitiveRow') < drill.indexOf('fn_generate_mistake_drill'), 'a time-sensitive question can be sent to the drill');
  assert(!/createAdminServerSupabaseClient|timeSensitiveQuestionIds/.test(drill), 'the drill path uses the service role');
  same([M.isTimeSensitiveRow({ questions: { time_sensitive: true } }), M.isTimeSensitiveRow({ questions: [{ time_sensitive: true }] }), M.isTimeSensitiveRow({ questions: { time_sensitive: false } }), M.isTimeSensitiveRow({ questions: null })], [true, true, false, false], 'isTimeSensitiveRow');
  const sql = read(M174);
  assert(/CREATE OR REPLACE FUNCTION public\.fn_qf_version_is_servable[\s\S]*?AND NOT EXISTS \(SELECT 1 FROM public\.question_versions v\s+JOIN public\.questions q ON q\.id = v\.question_id\s+WHERE v\.id = p_version_id AND q\.time_sensitive\);/.test(sql), 'the servable predicate (drills, mocks, battles) no longer refuses time-sensitive');
  // the card: tag shown; no Drill button
  const card = overrides[CARD] ?? read(CARD);
  assert(/\{mistake\.timeSensitive && <Badge tone="warning" data-mistake-time-sensitive="">Time-sensitive: answer may have changed<\/Badge>\}/.test(card), 'the card has no time-sensitive tag');
  assert(/\{!mistake\.timeSensitive && \(\s+<ButtonLink href=\{`\/mistakes\/drill\?vaultId=/.test(card), 'a time-sensitive card offers a drill');
  // the exam page's "drill due"
  const exam = overrides[EXAM_PAGE] ?? read(EXAM_PAGE);
  assert(/const drillsDue = dueRows\.some\(\(v\) => !timeSensitive\.has\(v\.question_id\)\);/.test(exam), 'the exam page counts a time-sensitive question as a drill due');
  // Memory Lock due + the existing exclusions are unchanged
  // CA-8.4 (owner named OK, 31 Dec 2026): time-sensitive = left out once stale_after (IST) is reached (isQuestionFresh)
  assert(/const servable = items\.filter\(\(r\) => isQuestionFresh\(\(Array\.isArray\(r\.questions\) \? r\.questions\[0\] : r\.questions\) \?\? \{\}, today\)\);/.test(read(LOCK)) && /buildQueue\(\s+servable\.map/.test(read(LOCK)), 'Memory Lock due includes stale time-sensitive');
  assert((read(PRACTICE).match(/time_sensitive", false\)/g) || []).length >= 2, 'practice no longer excludes time-sensitive');
  assert(/q\.status === 'published' && isQuestionFresh\(q, todayIst\)/.test(read(DAILY)), 'Daily 10Q no longer excludes stale time-sensitive');
  assert(/\.eq\("questions\.time_sensitive", false\)/.test(read(SELECTION)) && (read(REMEDIATION).match(/\.eq\("time_sensitive", false\)/g) || []).length >= 2, 'adaptive / remediation no longer exclude time-sensitive');
}

// ------------------------------------------------------------------------------------------------- R-13 F21
function ruleMistakesCopy(overrides = {}) {
  const h = overrides[HERO] ?? read(HERO);
  assert(/Every question you get wrong in practice or a mock test is saved here\./.test(h), 'the intro does not name practice');
  assert(!/wrong in a mock test is saved/.test(h), 'the old mock-only intro');
}

(async () => {
  console.log('REVIEW-STUDENT-FIXPACK — Review, practice and Mistakes (offline)');
  await test('R-01 F14 plain-English refusals', async () => {
    const note = await ruleMessages();
    const c = await controls(ruleMessages, [
      ['raw transition text', SERVICE, "return fail('QF_ILLEGAL_TRANSITION', reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from, to }));", "return fail('QF_ILLEGAL_TRANSITION', `${from} → ${to} is not allowed.`);"],
      ['raw rpc text', SERVICE, 'return fail(code, reviewErrorMessage(code, { raw: error?.message }));', "return fail(code, error?.message || 'x');"],
      ['no "Already sent"', MESSAGES, 'return "Already sent for review.";', 'return "IN_REVIEW → IN_REVIEW is not allowed.";'],
    ]);
    return `${note}; ${c}`;
  });
  await test('R-02 F14 the panel reads the question again after every change', async () => {
    ruleRefresh();
    return controls(ruleRefresh, [
      ['no reload on a refusal', QUEUE, 'setActionError(err);\n        reload(id);', 'setActionError(err);'],
      ['no reload after Send for review', QUEUE, 'onDecided(id, "IN_REVIEW", "Sent for review.");\n      reload(id);', 'onDecided(id, "IN_REVIEW", "Sent for review.");'],
    ]);
  });
  await test('R-03 F15 confirmations are the shared centred modal', async () => {
    ruleDialogs();
    return controls(ruleDialogs, [
      ['bare dialog', QUEUE, '<Dialog open={dialog === "reject"}', '<dialog open={dialog === "reject"}'],
      ['not centred', DIALOG, 'variant === "modal" && "m-auto', 'variant === "modal" && "m-0'],
    ]);
  });
  await test('R-04 F16 a admin direct approve; staff cannot', async () => {
    await ruleDirectApprove();
    return controls(ruleDirectApprove, [
      ['staff may direct approve', SERVICE, "if (from !== 'DRAFT' || ctx.role !== 'admin') return", "if (from !== 'DRAFT') return"],
      ['no checks before the first step', SERVICE, "const refused = await this.approvalRefusal(ctx, versionId, checklist);\n    if (refused) return refused;\n    const sent", 'const sent'],
    ]);
  });
  await test('R-05 F16 b key A records all six checks', async () => {
    await ruleKeyA();
    return controls(ruleKeyA, [
      ['checklist not in the audit row', SERVICE, "const recorded = to === 'APPROVED' && checklist ? { checklist } : {};", 'const recorded = {};'],
      ['key A without the six ticked', QUEUE, '    setChecklist(confirmed);\n', ''],
      ['key A for staff', QUEUE, 'if (isAdmin) confirmAllAndApprove();', 'confirmAllAndApprove();'],
    ]);
  });
  await test('R-06 F16 c Approve all seen (viewed marks, session, cap, staff, audit)', async () => {
    await ruleApproveSeen();
    return controls(ruleApproveSeen, [
      ['unseen approved', SERVICE, 'if (!seenInSession(marks, id, reviewSessionId, changed.get(id) ?? null)) {', 'if (false) {'],
      ['any session', FAST, 'if (m.target_id !== versionId || m.new_value?.session !== sessionId) return false;', 'if (m.target_id !== versionId) return false;'],
      ['no age limit', FAST, 'now - at <= VIEW_MARK_MAX_AGE_MS && ', ''],
      ['changes ignored', FAST, ' && at >= changed', ''],
      ['staff allowed', SERVICE, "      if (ctx.role !== 'admin') return fail('QF_ADMIN_ONLY', reviewErrorMessage('QF_ADMIN_ONLY'));\n      const ids = batchIds(versionIds);\n      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));\n      if (!isReviewSessionId", "      const ids = batchIds(versionIds);\n      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));\n      if (!isReviewSessionId"],
      ['no cap', FAST, 'return list.length > max ? null : list;', 'return list;'],
      ['no summary row', SERVICE, "await this.audit(ctx, 'QF_BULK_APPROVED_SEEN'", "void (ctx, 'QF_BULK_APPROVED_SEEN'"],
    ]);
  });
  await test('R-07 F16 d bulk Publish: APPROVED only, per-question failures, admin only', async () => {
    await ruleBulkPublish();
    return controls(ruleBulkPublish, [
      ['publishes a draft', SERVICE, "if (from !== 'APPROVED') {\n      return fail('QF_ILLEGAL_TRANSITION', reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from, to: 'PUBLISHED' }));\n    }", ''],
      ['staff allowed', SERVICE, "      if (ctx.role !== 'admin') return fail('QF_ADMIN_ONLY', reviewErrorMessage('QF_ADMIN_ONLY'));\n      const ids = batchIds(versionIds);\n      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));\n      const done", "      const ids = batchIds(versionIds);\n      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));\n      const done"],
      ['first failure stops the rest', SERVICE, "        else failed.push({ id, message: res.error || reviewErrorMessage(res.errorCode) });\n      }\n      if (ids.length > 0) {", "        else { failed.push({ id, message: res.error || '' }); break; }\n      }\n      if (ids.length > 0) {"],
    ]);
  });
  await test('R-08 F16 e no blind approve, no publish without APPROVED, admin-only actions', async () => {
    ruleNoBlindPath();
    return controls(ruleNoBlindPath, [
      ['bulk action open to staff', QF_ACTIONS, "export async function qfBulkPublishAction(versionIds: string[]) {\n  const __auth = await guardAdminAction({ permission: \"questions.bulk_publish\" });", "export async function qfBulkPublishAction(versionIds: string[]) {\n  const __auth = await guardAdminAction({ permission: \"questions.publish\" });"],
      ['an approve-all action', QF_ACTIONS, '/** REVIEW-STUDENT-FIXPACK F16 d', 'export async function qfApproveAllAction() { return null; }\n/** REVIEW-STUDENT-FIXPACK F16 d'],
      // PASSAGE-GROUPS P1: the set paths
      ['a set approved without the passage check', SERVICE, "const missing = [PASSAGE_SET_CHECK, ...QF_REVIEW_CHECKLIST_ITEMS].filter((i) => checklist?.[i.id] !== true);\n      if (!checklist || missing.length > 0) return fail('QF_CHECKLIST_REQUIRED'", "const missing = [...QF_REVIEW_CHECKLIST_ITEMS].filter((i) => checklist?.[i.id] !== true);\n      if (!checklist || missing.length > 0) return fail('QF_CHECKLIST_REQUIRED'"],
      ['a set approved past a blocking check', SERVICE, "if (set.blocking.length) return fail('QF_AUTO_CHECK_FAILED'", "if (false) return fail('QF_AUTO_CHECK_FAILED'"],
      ['a set published before APPROVED is checked', SERVICE, "if (from !== 'APPROVED') return fail('QF_ILLEGAL_TRANSITION', setErrorMessage('QF_ILLEGAL_TRANSITION', null, { from, to: 'PUBLISHED' }));", "if (from === 'REJECTED') return fail('QF_ILLEGAL_TRANSITION', setErrorMessage('QF_ILLEGAL_TRANSITION', null, { from, to: 'PUBLISHED' }));"],
      ['set publish open to anyone who may view', QF_ACTIONS, "export async function qfPublishSetAction(passageVersionId: string) {\n  const __auth = await guardAdminAction({ permission: \"questions.publish\" });", "export async function qfPublishSetAction(passageVersionId: string) {\n  const __auth = await guardAdminAction({ permission: \"questions.view\" });"],
      ['set approve open to editors', QF_ACTIONS, "export async function qfApproveSetAction(passageVersionId: string, checklist: Record<string, boolean>, notes?: string) {\n  const __auth = await guardAdminAction({ permission: \"questions.review\" });", "export async function qfApproveSetAction(passageVersionId: string, checklist: Record<string, boolean>, notes?: string) {\n  const __auth = await guardAdminAction({ permission: \"questions.edit\" });"],
    ]);
  });
  await test('R-09 audit log page hides the viewed marks by default', async () => {
    await ruleAuditHidden();
    return controls(ruleAuditHidden, [
      ['shown by default', PREMIUM, '} else if (!params.includeReviewViews) {', '} else if (false) {'],
      ['dashboard shows them', DASH, '.neq("action_type", REVIEW_VIEWED_ACTION)', ''],
      ['dashboard shows team changes', DASH, '.not("action_type", "like", "TEAM\\\\_%")', ''],
    ]);
  });
  await test('R-10 F28 no Hindi check for a LANGUAGE subject', async () => {
    await ruleLanguageSubject();
    return controls(ruleLanguageSubject, [
      ['always shown', CHECKS, 'return i.languageSubject ? checks.filter((c) => c.id !== "hindi_linked") : checks;', 'return checks;'],
      ['root subject ignored', SERVICE, "return !sErr && subject?.subject_type === 'LANGUAGE';", 'return false;'],
    ]);
  });
  await test('R-11 F18 practice header: number left, score right', async () => {
    rulePracticeHeader();
    return controls(rulePracticeHeader, [
      ['number twice', RUNNER, 'current={index} />', 'current={index} label={C.progress(index + 1, questions.length)} />'],
      ['no score', PRACTICE_COPY, 'scoreSoFar: (n: number) => `${n} correct`,', 'scoreSoFar: (n: number) => `Question ${n}`,'],
    ]);
  });
  await test('R-12 F19 time-sensitive: listed and tagged, never due / revise-first / drilled', async () => {
    await ruleTimeSensitive();
    return controls(ruleTimeSensitive, [
      ['due counted', MISTAKES, 'if (!isTimeSensitive && (dueRes.dueState === "DUE_NOW" || dueRes.dueState === "DUE_REFRESH")) {', 'if ((dueRes.dueState === "DUE_NOW" || dueRes.dueState === "DUE_REFRESH")) {'],
      ['revise first', MISTAKES, 'if (!isTimeSensitive) {\n        scoredItems.push(', 'if (true) {\n        scoredItems.push('],
      ['drilled', MISTAKES, '!isTimeSensitiveRow(m)', 'true'],
      ['no tag', CARD, 'Time-sensitive: answer may have changed', 'Time-sensitive'],
      ['flag ignored', MISTAKES, '.eq("time_sensitive", true);', ';'],
    ]);
  });
  await test('R-13 F21 Mistakes intro names practice', async () => {
    ruleMistakesCopy();
    return controls(ruleMistakesCopy, [['old copy', HERO, 'wrong in practice or a mock test', 'wrong in a mock test']]);
  });
  console.log(`\nREVIEW-STUDENT-FIXPACK: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
