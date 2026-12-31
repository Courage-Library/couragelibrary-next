#!/usr/bin/env node
/**
 * RESIL-MOCK — offline gate for the mock player's failure cases (RESILIENCE_AUDIT_MATRIX R1–R7, owner 31 Dec 2026).
 * Runs the REAL modules (answer-sync engine, device queue, AssessmentService) with fake timers, a fake server and an
 * in-memory service-role database. No network, no DB. Every case has a negative control: the fix is mutated away in the
 * source and the case MUST fail (the audit's two simulations are RM-1 and RM-2).
 *   RM-1 R1 ordered saves: one request per question on the wire; a late, older copy never decides the answer (heal
 *        re-send after an uncertain delivery); the submit re-sends what the server holds differently
 *   RM-2 R2 a lost session is not time over: 401 → "signed_out", 404 → "wrong_account"; nothing is sent while paused,
 *        every answer stays on the device; resume() sends them; the device-queue flush reports 401 / 404
 *   RM-3 R2 server: saveAnswer / submit / attempt-state tell signed out (401 AUTH_REQUIRED), another account (404
 *        ATTEMPT_NOT_FOUND) and "could not check" (503) apart; never "closed"
 *   RM-4 R3 a half-failed submit (result written, attempt not closed) is finished by the retry: same result id, scores of
 *        the answers as they are, no duplicate section rows; Mistake Vault + coins run exactly once (also when two
 *        submits race); the sweep moves a failing row to the back so it cannot starve the others
 *   RM-5 R4 request time limits: fetchWithTimeout aborts and rejects; save / flush / submit / state use it
 *   RM-6 R5 the countdown re-syncs to the server's remaining time (midpoint of the round trip, 2 s tolerance, slow or
 *        bad samples ignored); no device clock
 *   RM-7 R6 + R7: the exam error screen has no "Go Home" and resumes by reloading; answers not received are named
 *        exactly (D3) and the device copies are not cleared before the result page has compared them
 *   RM-8 R2 a refused save (database rule 42501) is "closed" (= "Time is over") only when a fresh read shows the attempt
 *        closed or past its save window; in time → "error" (503, retried); session gone → "auth"
 * Run: node scripts/test_resil_mock.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

// ---------------------------------------------------------------- module loading (real TS, stubbed side systems)
const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const COMPILER = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX };
const transpile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: COMPILER }).outputText, filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
/** load a TS file from (possibly mutated) source text — the negative controls */
function loadFrom(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: COMPILER }).outputText, filename);
  return m.exports;
}
/** a mutation must change the source (else the control proves nothing) */
function mutate(src, from, to) {
  const out = typeof from === 'string' ? src.split(from).join(to) : src.replace(from, to);
  if (out === src) throw new Error(`negative control did not apply: ${String(from).slice(0, 80)}`);
  return out;
}

let DB = null; // in-memory service-role DB (RM-4)
let userClient = null; // the student's session client (RM-3)
const sideEffects = { mistakes: 0, rewards: 0 };
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath() {} },
  '@/lib/supabase/server': {
    createAdminServerSupabaseClient: () => DB,
    createServerSupabaseClient: async () => {
      if (!userClient) throw new Error('no request scope');
      return userClient;
    },
    createPublicServerSupabaseClient: () => DB,
  },
  '@/services/gamification.service': { GamificationService: { awardMockCompletionReward: async () => { sideEffects.rewards++; } } },
  '@/services/mistake.service': { MistakeService: { recordExamMistakes: async () => { sideEffects.mistakes++; return { success: true, failedCount: 0, recordedCount: 1 }; } } },
  '@/services/premium-entitlement.service': { PremiumEntitlementService: {} },
  '@/services/content.service': { ContentService: {} },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};

// ---------------------------------------------------------------- fake clock + timers (virtual time)
function clock() {
  let t = 0;
  let seqNo = 0;
  const timers = new Map();
  const api = {
    now: () => t,
    setTimer: (fn, ms) => {
      const id = ++seqNo;
      timers.set(id, { at: t + Math.max(0, ms), fn });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await flushMicro();
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [id, x];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
        await flushMicro();
      }
      t = end;
      await flushMicro();
    },
  };
  return api;
}
const flushMicro = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/**
 * a fake save endpoint on the virtual clock: each request reaches the server `arriveMs` after it is sent (the write
 * happens then) and its reply comes back `replyMs` after it is sent — or the client gives up (throws) at `throwAtMs`.
 * The server keeps the LAST write that ARRIVED (like the upsert).
 */
function fakeServer(c, plan) {
  const held = {};
  let onWire = 0;
  let maxOnWire = 0;
  const posts = [];
  const post = (body) => {
    const n = posts.length;
    posts.push(body);
    const p = plan(n, body) || {};
    onWire++;
    maxOnWire = Math.max(maxOnWire, onWire);
    if (p.arriveMs !== undefined) c.setTimer(() => { held[body.mockQuestionId] = body.selectedOption; }, p.arriveMs);
    return new Promise((resolve, reject) => {
      if (p.throwAtMs !== undefined) c.setTimer(() => { onWire--; reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })); }, p.throwAtMs);
      else c.setTimer(() => { onWire--; resolve({ status: p.status ?? 200, json: async () => ({ success: (p.status ?? 200) === 200 }) }); }, p.replyMs ?? 100);
    });
  };
  return { held, posts, post, maxOnWire: () => maxOnWire };
}
function engineWith(S, c, server, online = () => true) {
  const kept = {};
  const statuses = [];
  const e = S.createAnswerSync('att', {
    post: server.post,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    isOnline: online,
    keep: (id, a) => { kept[id] = a.selectedOption; },
    forget: (id) => { delete kept[id]; },
    onStatus: (s) => statuses.push(s),
    now: c.now,
  });
  return { e, kept, statuses };
}
const ans = (o) => ({ selectedOption: o, isMarkedForReview: false, timeSpentSeconds: 5 });

const SYNC = 'lib/assessment/answer-sync.ts';

/** RM-1 scenario A (the audit's simulation 1): tap A, then B while A is still on the wire; A is slow, B would be fast */
async function scenarioA(S) {
  const c = clock();
  const server = fakeServer(c, (n) => (n === 0 ? { arriveMs: 2000, replyMs: 2100 } : { arriveMs: 50, replyMs: 100 }));
  const { e, kept } = engineWith(S, c, server);
  e.save('q1', ans('A'));
  await c.advance(300); // A sent at 150 ms
  e.save('q1', ans('B'));
  await c.advance(10_000);
  return { held: server.held.q1, maxOnWire: server.maxOnWire(), status: e.status(), kept: Object.keys(kept), posts: server.posts.length };
}
/** RM-1 scenario B: A's reply is lost (client timeout at 15 s) but A reaches the server late (25 s); B is tapped and confirmed meanwhile */
async function scenarioB(S) {
  const c = clock();
  const server = fakeServer(c, (n) => (n === 0 ? { arriveMs: 25_000, throwAtMs: 15_000 } : { arriveMs: 50, replyMs: 100 }));
  const { e, kept } = engineWith(S, c, server);
  e.save('q1', ans('A'));
  await c.advance(15_200); // A sent at 150, gave up at 15,150
  e.save('q1', ans('B'));
  await c.advance(1000); // B confirmed
  const statusAfterB = e.status();
  await c.advance(60_000); // A's late copy lands at 25,150; the heal re-send follows
  return { held: server.held.q1, statusAfterB, status: e.status(), kept: Object.keys(kept), posts: server.posts.length };
}

(async () => {
  console.log('RESIL-MOCK');
  const syncSrc = read(SYNC);
  const S = require(path.join(ROOT, SYNC));

  await test('RM-1 R1 ordered saves: one request per question; a late older copy never wins; submit re-sends differences', async () => {
    const a = await scenarioA(S);
    assert(a.held === 'B' && a.maxOnWire === 1 && a.status === 'saved' && a.kept.length === 0, `scenario A ${JSON.stringify(a)}`);
    const b = await scenarioB(S);
    assert(b.held === 'B' && b.status === 'saved' && b.statusAfterB === 'saved' && b.kept.length === 0 && b.posts === 3, `scenario B ${JSON.stringify(b)}`);
    // negative controls: without single-flight the audit's result comes back (server holds A); without the heal re-send
    // the late copy decides the answer
    const noSingle = loadFrom(SYNC, mutate(syncSrc, '    if (p.inFlight) return;\n', ''));
    const na = await scenarioA(noSingle);
    assert(na.held === 'A' && na.maxOnWire === 2, `control (no single-flight) must reproduce the audit: ${JSON.stringify(na)}`);
    const noHeal = loadFrom(SYNC, mutate(syncSrc, 'cur.uncertainAt !== null && now() - cur.uncertainAt < HEAL_MS', 'false'));
    const nb = await scenarioB(noHeal);
    assert(nb.held === 'A', `control (no heal) must leave the stale answer: ${JSON.stringify(nb)}`);
    // the submit compares the server's copy with the device and re-sends every difference, then drains again
    const N = require(path.join(ROOT, 'lib/assessment/not-received.ts'));
    const resend = N.answersToResend({ q1: { selectedOption: 'B', isMarkedForReview: false }, q2: { selectedOption: 'C', isMarkedForReview: true }, q3: { selectedOption: 'D', isMarkedForReview: false } }, { q1: { selectedOption: 'A', isMarkedForReview: false }, q2: { selectedOption: 'C', isMarkedForReview: false }, q3: { selectedOption: 'D', isMarkedForReview: false } });
    assert(JSON.stringify(resend) === '["q1","q2"]', `resend ${JSON.stringify(resend)}`);
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert(/const state = await fetchAttemptState\(true\);[\s\S]{0,200}answersToResend\(answersRef\.current, state\.answers\)[\s\S]{0,300}getSync\(\)\.save\(id, a\)[\s\S]{0,120}drained = await drainBeforeSubmit\(drainDeps, waits\)/.test(P), 'player: verify-before-submit');
    return `A: server ${a.held}, 1 on the wire (control: ${na.held}) · B: ${b.posts} posts, server ${b.held} (control: ${nb.held})`;
  });

  await test('RM-2 R2 lost session ≠ time over: paused, kept on the device, resumed after signing in again', async () => {
    const run = async (Sx, status) => {
      const c = clock();
      const server = fakeServer(c, (n) => (n === 0 ? { status, replyMs: 100 } : { replyMs: 100 }));
      const { e, kept } = engineWith(Sx, c, server);
      e.save('q1', ans('A'));
      await c.advance(500);
      const paused = { status: e.status(), closed: e.isClosed(), kept: Object.keys(kept), pending: e.pendingCount() };
      e.save('q2', ans('B')); // a tap while paused: kept, not sent
      await c.advance(120_000);
      const whilePaused = { posts: server.posts.length, kept: Object.keys(kept).sort() };
      e.resume();
      await c.advance(2000);
      return { paused, whilePaused, after: { status: e.status(), kept: Object.keys(kept), held: { ...server.held }, posts: server.posts.length } };
    };
    const r401 = await run(S, 401);
    assert(r401.paused.status === 'signed_out' && !r401.paused.closed && r401.paused.kept.join() === 'q1' && r401.paused.pending === 1, `401 ${JSON.stringify(r401.paused)}`);
    assert(r401.whilePaused.posts === 1 && r401.whilePaused.kept.join() === 'q1,q2', `paused ${JSON.stringify(r401.whilePaused)}`);
    assert(r401.after.status === 'saved' && r401.after.kept.length === 0 && r401.after.posts === 3, `resumed ${JSON.stringify(r401.after)}`);
    const r404 = await run(S, 404);
    assert(r404.paused.status === 'wrong_account' && !r404.paused.closed, `404 ${JSON.stringify(r404.paused)}`);
    // negative control: the audit's behaviour (a 401 treated like "closed") stops for good and never resumes
    const asClosed = loadFrom(SYNC, mutate(syncSrc, '  if (res.status === 401) return "auth";\n', '  if (res.status === 401) return "closed";\n'));
    const c401 = await run(asClosed, 401);
    assert(c401.paused.status === 'closed' && c401.after.status === 'closed' && c401.after.kept.length > 0, `control must reproduce the audit: ${JSON.stringify(c401)}`);

    // the device-queue flush: 401 / 404 report the pause and keep the queue; 409 moves the answer to "not sent"
    const store = new Map();
    global.window = {};
    global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const { OfflineAnswerQueue: Q } = require(path.join(ROOT, 'lib/assessment/offline-queue.ts'));
    const blocked = [];
    Q.enqueue('att', 'q1', 'A', false, 5);
    global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ success: false }) });
    await Q.flush('att', { onBlocked: (k) => blocked.push(k) });
    assert(blocked.join() === 'auth' && Q.getPending('att').length === 1, `flush 401: blocked ${blocked} · pending ${Q.getPending('att').length}`);
    global.fetch = async () => ({ ok: false, status: 409, json: async () => ({ success: false }) });
    await Q.flush('att');
    assert(Q.getPending('att').length === 0 && Q.getUnsent('att').length === 1 && Q.getAllLocal('att').length === 1, 'flush 409: kept as "not sent" for the result page');
    Q.clearAll('att');
    assert(Q.getAllLocal('att').length === 0, 'clearAll');
    delete global.window;
    delete global.localStorage;
    delete global.fetch;
    return `401 → signed_out, 2 answers kept, resumed → saved (control: ${c401.paused.status}) · 404 → wrong_account · flush keeps the queue`;
  });

  const { AssessmentService } = require(path.join(ROOT, 'services/assessment.service.ts'));

  await test('RM-3 R2 server: signed out → 401, another account → 404, could not check → 503 — never "closed"', async () => {
    const att = (data, error = null) => ({ from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data, error }) }; return q; } });
    const withAuth = (base, getUser) => ({ ...base, auth: { getUser } });
    const save = () => AssessmentService.saveAnswer('att', 'mq', 'A', false, 5);
    userClient = withAuth(att(null), async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }));
    assert((await save()) === 'auth', 'signed out → auth');
    userClient = withAuth(att(null), async () => ({ data: { user: { id: 'u2' } }, error: null }));
    assert((await save()) === 'not_found', 'another account → not_found');
    userClient = withAuth(att(null), async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } }));
    assert((await save()) === 'error', 'session could not be checked → error (503, retried)');
    userClient = withAuth(att(null, { code: '57014', message: 'timeout' }), async () => ({ data: { user: { id: 'u1' } }, error: null }));
    assert((await save()) === 'error', 'read failed → error');
    // submit: the same three answers, with codes the route maps to 401 / 503 / 404
    userClient = withAuth(att(null), async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }));
    const s1 = await AssessmentService.submitTestAttempt('att');
    userClient = withAuth(att(null), async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } }));
    const s2 = await AssessmentService.submitTestAttempt('att');
    DB = makeDb();
    userClient = withAuth(att(null), async () => ({ data: { user: { id: 'u2' } }, error: null }));
    const s3 = await AssessmentService.submitTestAttempt('att');
    assert(s1.code === 'AUTH_REQUIRED' && s2.code === 'SESSION_UNAVAILABLE' && s3.code === 'ATTEMPT_NOT_FOUND', `submit codes ${s1.code} / ${s2.code} / ${s3.code}`);
    userClient = null;
    // routes
    const saveRoute = code(read('app/api/assessment/save-answer/route.ts'));
    assert(/result === "auth"\) return NextResponse\.json\(\{ success: false, code: "AUTH_REQUIRED" \}, \{ status: 401 \}\)/.test(saveRoute) && /result === "not_found"\) return NextResponse\.json\(\{ success: false, code: "ATTEMPT_NOT_FOUND" \}, \{ status: 404 \}\)/.test(saveRoute), 'save route 401 / 404');
    const submitRoute = code(read('app/api/assessment/submit-attempt/route.ts'));
    assert(/"AUTH_REQUIRED" \? 401 : result\.code === "ATTEMPT_NOT_FOUND" \? 404 : result\.code === "SESSION_UNAVAILABLE" \? 503 : 200/.test(submitRoute), 'submit route status map');
    const stateRoute = code(read('app/api/assessment/attempt-state/route.ts'));
    assert(/status: 401/.test(stateRoute) && /status: 404/.test(stateRoute) && /"Cache-Control": "no-store"/.test(stateRoute) && !/error\.message|String\(e/.test(stateRoute), 'state route: fixed codes, no-store, no error text');
    // the player: signed out offers "Sign in again" back to the SAME test (the take page resumes the same attempt)
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert(/`\/auth\/login\?next=\$\{encodeURIComponent\(`\/mock-tests\/\$\{fixedSession\?\.testId \?\? ""\}\/take`\)\}`/.test(P) && /data-sign-in-again/.test(P) && /onClick=\{\(\) => startTransition\(\(\) => void logoutAction\(\)\)\}/.test(P), 'sign in again / sign out');
    assert(/if \(data && getSync\(\)\.blockedReason\(\)\) getSync\(\)\.resume\(\);/.test(P), 'resume after a good state check');
    // negative control: the old saveAnswer (a missing attempt = "closed") fails the first case
    const svcSrc = read('services/assessment.service.ts');
    const old = mutate(svcSrc, 'if (!att || attErr) return AssessmentService.whyNoAttempt(supabase, attErr);\n    if (att.status !== "in_progress") return "closed";', 'if (!att || att.status !== "in_progress") return "closed";');
    const { AssessmentService: Old } = loadFrom('services/assessment.service.ts', old);
    userClient = withAuth(att(null), async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }));
    const oldSave = await Old.saveAnswer('att', 'mq', 'A', false, 5);
    userClient = null;
    assert(oldSave === 'closed', `control must reproduce the audit (closed), got ${oldSave}`);
    return 'auth / not_found / error · submit AUTH_REQUIRED / SESSION_UNAVAILABLE / ATTEMPT_NOT_FOUND · control: closed';
  });

  await test('RM-8 R2 a refused save never shows "Time is over" while time remains (STUDENT-UI-AUDIT question)', async () => {
    // The database write rule (fn_attempt_answer_writable) refuses with 42501 for a lost session, a closed attempt, time
    // over AND a question outside the student's paper. Only a fresh read that shows the attempt closed or past its save
    // window may answer "closed" (→ 409 → the player's "Time is over — saving stopped").
    DB = makeDb();
    const m = seedMock();
    const recent = new Date(Date.now() - 5 * 60e3).toISOString();
    const reads = (...rows) => {
      let n = 0;
      return {
        auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
        from: (table) => {
          const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[Math.min(n++, rows.length - 1)], error: null }), upsert: async () => ({ data: null, error: table === 'attempt_answers' ? { code: '42501', message: 'new row violates row-level security policy' } : null }) };
          return q;
        },
      };
    };
    const row = (o = {}) => ({ status: 'in_progress', started_at: recent, mock_test_id: m.mockId, ...o });
    const save = (Svc = AssessmentService) => Svc.saveAnswer('att', m.qs[0], 'A', false, 5);
    userClient = reads(row(), row());
    const inTime = await save();
    assert(inTime === 'error', `refused while in time (question outside the paper) → error (503, never "closed"), got ${inTime}`);
    userClient = reads(row(), row({ status: 'submitted' }));
    const submitted = await save();
    assert(submitted === 'closed', `refused and the attempt is submitted → closed, got ${submitted}`);
    userClient = reads(row(), row({ started_at: hoursAgo(2) }));
    const late = await save();
    assert(late === 'closed', `refused and past the save window (server clock) → closed, got ${late}`);
    const gone = reads(row(), null);
    gone.auth = { getUser: async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }) };
    userClient = gone;
    const signedOut = await save();
    assert(signedOut === 'auth', `refused and the session is gone → auth (401), got ${signedOut}`);
    // the player: "Time is over" comes only from 409 ("closed") or the server-synced countdown's auto submit
    const S = code(read('lib/assessment/answer-sync.ts'));
    assert((S.match(/return "closed"/g) || []).length === 2 && /if \(res\.status === 409\) return "closed";/.test(S), 'answer-sync: only HTTP 409 becomes "closed"');
    const R = code(read('app/api/assessment/save-answer/route.ts'));
    assert((R.match(/status: 409/g) || []).length === 1 && /result === "closed"\) return NextResponse\.json\(\{ success: false, code: "ATTEMPT_CLOSED" \}, \{ status: 409 \}\)/.test(R), 'save route: 409 only for "closed"');
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert((P.match(/"time_expired"/g) || []).length >= 1 && /setSubmissionState\(isAutoSubmit \? "time_expired" : "submitting"\)/.test(P), 'player: "time_expired" only on the auto submit');
    // negative control: the old mapping (every 42501 = "closed") shows time over while time remains
    userClient = null;
    const svcSrc = read('services/assessment.service.ts');
    const oldSrc = mutate(svcSrc, /    if \(\(error as \{ code\?: string \}\)\.code !== "42501"\) return "error";\n[\s\S]*?\? "closed" : "error";\n/, '    return (error as { code?: string }).code === "42501" ? "closed" : "error";\n');
    const { AssessmentService: Old } = loadFrom('services/assessment.service.ts', oldSrc);
    userClient = reads(row(), row());
    const oldInTime = await save(Old);
    userClient = null;
    assert(oldInTime === 'closed', `control must reproduce the gap (closed while in time), got ${oldInTime}`);
    return 'in time → error · submitted → closed · past window → closed · signed out → auth · only 409 / auto submit show time over · control: closed';
  });

  await test('RM-4 R3 half-failed submit finished by the retry; side effects once; the sweep cannot be starved', async () => {
    process.env.EXAM_FINALIZE_ENABLED = 'true';
    const run = async (Svc) => {
      // (a) the close fails once: the result row exists, the attempt stays open; the student changes an answer; retry
      DB = makeDb();
      sideEffects.mistakes = 0;
      sideEffects.rewards = 0;
      const m = seedMock();
      const at = seedAttempt(m, { startedAt: new Date(Date.now() - 10 * 60e3).toISOString() });
      DB.failOnce = (table, op, payload) => table === 'test_attempts' && op === 'update' && payload && payload.status === 'submitted';
      const first = await Svc.submitTestAttempt(at, 'u1');
      const openAfterFirst = DB.t.test_attempts[0].status;
      DB.t.attempt_answers.find((a) => a.mock_question_id === m.qs[3]).selected_option_key = 'B'; // Q4 now answered (correct)
      const second = await Svc.submitTestAttempt(at, 'u1');
      const third = await Svc.submitTestAttempt(at, 'u1');
      const r = DB.t.test_results.filter((x) => x.attempt_id === at);
      const a = { first, openAfterFirst, second, third, results: r.length, score: r[0] && r[0].total_score, sections: DB.t.section_results.length, status: DB.t.test_attempts[0].status, mistakes: sideEffects.mistakes, rewards: sideEffects.rewards };
      // (b) two submits race on a fresh attempt
      DB = makeDb();
      sideEffects.mistakes = 0;
      sideEffects.rewards = 0;
      const m2 = seedMock();
      const at2 = seedAttempt(m2, { startedAt: new Date(Date.now() - 10 * 60e3).toISOString() });
      const [x, y] = await Promise.all([Svc.submitTestAttempt(at2, 'u1'), Svc.submitTestAttempt(at2, 'u1')]);
      const b = { ok: x.success && y.success && x.resultId === y.resultId, results: DB.t.test_results.length, sections: DB.t.section_results.length, mistakes: sideEffects.mistakes, rewards: sideEffects.rewards };
      return { a, b };
    };
    const { a, b } = await run(AssessmentService);
    assert(!a.first.success && a.openAfterFirst === 'in_progress', `a failed close is not a success: ${JSON.stringify(a.first)} / ${a.openAfterFirst}`);
    assert(a.second.success && a.third.success && a.second.resultId === a.third.resultId && a.results === 1 && a.status === 'submitted', `retry ${JSON.stringify(a)}`);
    assert(a.score === 5.5 && a.sections === 2, `the retry scores the answers as they are now (5.5, 2 section rows): ${a.score} / ${a.sections}`);
    assert(a.mistakes === 1 && a.rewards === 1, `side effects once: vault ${a.mistakes} · coins ${a.rewards}`);
    assert(b.ok && b.results === 1 && b.sections === 2 && b.mistakes === 1 && b.rewards === 1, `race ${JSON.stringify(b)}`);
    // negative controls: the old 23505 path (return the winner, never finish) and an unconditional close
    const svcSrc = read('services/assessment.service.ts');
    const { AssessmentService: NoRepair } = loadFrom('services/assessment.service.ts', mutate(svcSrc, 'if ((still as any)?.status !== "in_progress") return { success: true, resultId: (winner as any).id };', 'return { success: true, resultId: (winner as any).id };'));
    const nr = await run(NoRepair);
    assert(nr.a.status === 'in_progress', `control (no repair) must leave the attempt open: ${nr.a.status}`);
    const { AssessmentService: NoCond } = loadFrom('services/assessment.service.ts', mutate(svcSrc, '.eq("id", attemptId).eq("status", "in_progress").select("id");', '.eq("id", attemptId).select("id");'));
    const nc = await run(NoCond);
    assert(nc.b.mistakes === 2, `control (unconditional close) must double the vault: ${nc.b.mistakes}`);

    // the sweep: a row that keeps failing goes to the back; the next sweep reaches the other one
    const sweep = async (Svc) => {
      DB = makeDb();
      const m3 = seedMock();
      const poison = seedAttempt(m3, { startedAt: hoursAgo(30), userId: 'u1' });
      const good = seedAttempt(m3, { startedAt: hoursAgo(20), userId: 'u2' });
      DB.t.test_attempts.forEach((x) => { x.last_activity_at = x.started_at; });
      DB.failAlways = (table, op, payload) => table === 'test_results' && op === 'insert' && payload && payload.attempt_id === poison;
      const s1 = await Svc.finalizeExpiredAttempts({ limit: 1 });
      const s2 = await Svc.finalizeExpiredAttempts({ limit: 1 });
      return { s1, s2, good: DB.t.test_attempts.find((x) => x.id === good).status };
    };
    const sw = await sweep(AssessmentService);
    assert(sw.s1.failed === 1 && sw.s2.finalized === 1 && sw.good === 'submitted', `sweep ${JSON.stringify(sw)}`);
    const { AssessmentService: NoRotate } = loadFrom('services/assessment.service.ts', mutate(svcSrc, '        .order("last_activity_at", { ascending: true })\n', ''));
    const swc = await sweep(NoRotate);
    assert(swc.good === 'in_progress', `control (no rotation) must starve the good row: ${JSON.stringify(swc)}`);
    return `retry → one result (5.5), 2 sections, vault 1, coins 1 · race → vault 1 · sweep reaches the next row (controls: open / vault 2 / starved)`;
  });

  await test('RM-5 R4 request time limits: abort + reject after the limit; save / flush / submit / state use them', async () => {
    const F = require(path.join(ROOT, 'lib/assessment/fetch-timeout.ts'));
    const c = clock();
    let aborted = false;
    const hang = (_i, init) => new Promise(() => { init.signal.addEventListener('abort', () => { aborted = true; }); });
    let err = null;
    F.fetchWithTimeout('/x', {}, 15_000, hang, { setTimer: c.setTimer, clearTimer: c.clearTimer }).catch((e) => { err = e; });
    await c.advance(14_999);
    assert(err === null, 'not before the limit');
    await c.advance(2);
    assert(err && err.name === 'TimeoutError' && aborted, `rejected + aborted: ${err && err.name} / ${aborted}`);
    const ok = await F.fetchWithTimeout('/x', {}, 15_000, async () => ({ status: 200 }), { setTimer: c.setTimer, clearTimer: c.clearTimer });
    assert(ok.status === 200, 'a fast reply passes');
    const sig = F.timeoutSignal(45_000, { setTimer: c.setTimer, clearTimer: c.clearTimer });
    await c.advance(44_999);
    const early = sig.aborted;
    await c.advance(2);
    assert(!early && sig.aborted, 'timeoutSignal fires at the limit');
    assert(F.SAVE_TIMEOUT_MS === 15_000 && F.SUBMIT_TIMEOUT_MS === 45_000 && F.STATE_TIMEOUT_MS === 10_000, 'limits');
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert(/fetchWithTimeout\("\/api\/assessment\/save-answer"[\s\S]{0,200}SAVE_TIMEOUT_MS\)/.test(P) && /fetch\("\/api\/assessment\/submit-attempt", \{[\s\S]{0,250}signal: timeoutSignal\(SUBMIT_TIMEOUT_MS\)/.test(P) && /STATE_TIMEOUT_MS\)/.test(P), 'player save / submit / state');
    assert(!/await fetch\("\/api\/assessment\/save-answer"/.test(P) && (P.match(/fetch\("\/api\/assessment\/submit-attempt"/g) || []).length === 1, 'no save / submit request without a time limit');
    const Qs = code(read('lib/assessment/offline-queue.ts'));
    assert(/fetchWithTimeout\(\s*"\/api\/assessment\/save-answer"[\s\S]{0,700}SAVE_TIMEOUT_MS,?\s*\)/.test(Qs), 'device-queue flush');
    return '15 s save · 45 s submit · 10 s state';
  });

  await test('RM-6 R5 the countdown re-syncs to the server deadline (no device clock)', () => {
    const T = require(path.join(ROOT, 'lib/assessment/timer.ts'));
    // the page thought 600 s were left at t=0; the server says 540 s at the midpoint of a 200 ms round trip at t=1000
    assert(T.resyncDeadlineMs(600_000, 540_000, 900, 1100) === 1000 + 540_000, 'moved to the server deadline');
    assert(T.resyncDeadlineMs(600_000, 599_500 - 1000, 900, 1100) === 600_000, 'within 2 s: unchanged');
    assert(T.resyncDeadlineMs(600_000, 540_000, 0, 20_000) === 600_000, 'a round trip over 10 s is ignored');
    assert(T.resyncDeadlineMs(600_000, NaN, 900, 1100) === 600_000 && T.resyncDeadlineMs(600_000, 540_000, 1100, 900) === 600_000, 'bad samples ignored');
    const timer = code(read('components/assessment/assessment-timer.tsx'));
    assert(/resyncDeadlineMs\(/.test(timer) && /\[serverTime\]/.test(timer) && !/Date\.now\(\)/.test(timer), 'timer: re-sync effect, monotonic only');
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert(/serverTime=\{serverTime\}/.test(P) && /setServerTime\(\{ remainingMs: data\.remainingMs, sentAtMs, receivedAtMs \}\)/.test(P), 'player feeds server samples');
    assert(/window\.addEventListener\("online", checkAttemptState\)/.test(P) && /document\.visibilityState === "visible"\) checkAttemptState\(\)/.test(P), 'checked when back online / visible');
    const svc = code(read('services/assessment.service.ts'));
    const fn = svc.slice(svc.indexOf('static async getAttemptState('), svc.indexOf('static async submitTestAttempt('));
    assert(/attemptDeadline\(att\.started_at, duration\)/.test(fn) && /Math\.max\(0, deadline - nowMs\)/.test(fn), 'remaining time from the server start + duration');
    // negative control: a resync that trusts any sample (no tolerance / RTT bound) moves on a slow sample
    const src = read('lib/assessment/timer.ts');
    const loose = loadFrom('lib/assessment/timer.ts', mutate(src, /if \(!ok \|\| receivedAtMs < sentAtMs[^\n]*\n/, '\n'));
    assert(loose.resyncDeadlineMs(600_000, 540_000, 0, 20_000) !== 600_000, 'control: without the RTT bound a slow sample moves the deadline');
    return '±2 s tolerance · RTT ≤ 10 s';
  });

  await test('RM-7 R6 exam error screen + R7 answers not received named exactly (D3)', () => {
    const N = require(path.join(ROOT, 'lib/assessment/not-received.ts'));
    const orders = { a: 3, b: 7, c: 9, d: 12 };
    const local = [
      { mockQuestionId: 'a', selectedOption: 'B' }, // server never got it
      { mockQuestionId: 'b', selectedOption: 'C' }, // server holds an older answer
      { mockQuestionId: 'c', selectedOption: 'A' }, // only the reply was lost: server has it
      { mockQuestionId: 'x', selectedOption: 'A' }, // not a question of this attempt
    ];
    const server = { b: { selectedOption: 'D', isMarkedForReview: false }, c: { selectedOption: 'A', isMarkedForReview: false } };
    const nums = N.answersNotReceived(local, server, orders);
    assert(JSON.stringify(nums) === '[3,7]', `numbers ${JSON.stringify(nums)}`);
    assert(N.notReceivedMessage(nums) === '2 answers were not received by the server before the time limit, so they were not counted: Questions 3 and 7.', N.notReceivedMessage(nums));
    assert(N.notReceivedMessage([12]) === '1 answer was not received by the server before the time limit, so it was not counted: Question 12.', N.notReceivedMessage([12]));
    assert(N.notReceivedMessage([]) === '', 'nothing → no notice');
    const P = code(read('app/(exam)/mock-tests/[id]/take/player-client.tsx'));
    assert(!/OfflineAnswerQueue\.clear\(session\.attemptId\)/.test(P), 'the player keeps the device copies after a submit (the result page compares them)');
    const notice = code(read('components/assessment/unsent-answers-notice.tsx'));
    assert(/answers=1/.test(notice) && /data\.status === "in_progress"/.test(notice) && /answersNotReceived\(local, data\.answers, data\.orders\)/.test(notice) && /cl_mock_queue_\$\{id\}/.test(notice) && /cl_mock_unsent_\$\{id\}/.test(notice) && /localStorage\.removeItem\(key\)/.test(notice) && !/offline-queue/.test(notice) && !/Date\.now/.test(notice), 'notice: server compare, cleared only for a closed attempt, no device clock');
    assert(/<UnsentAnswersNotice attemptId=\{id\} \/>/.test(read('app/(site)/mock-tests/[id]/result/page.tsx')), 'on the result page');
    const svc = code(read('services/assessment.service.ts'));
    const fn = svc.slice(svc.indexOf('static async getAttemptState('), svc.indexOf('static async submitTestAttempt('));
    assert(/renumberTaken\(filterTaken\(/.test(fn), 'question numbers as the player showed them (chosen sections renumbered)');
    // R6
    const boundary = read('app/(exam)/error.tsx');
    const screen = code(read('components/errors/exam-error-content.tsx'));
    assert(/^"use client";/.test(boundary) && /<ExamErrorContent \{\.\.\.props\} \/>/.test(boundary), 'exam boundary uses the exam screen');
    assert(!/Go Home|href="\/"|location\.href/.test(screen) && /window\.location\.reload\(\)/.test(screen) && /Resume test/.test(screen) && /timer keeps running/.test(screen), 'no Go Home; Resume test reloads');
    assert(!/components\/ui\/legacy/.test(screen), 'no legacy primitives (route budget + ledger)');
    // negative control: the generic card (the audit's finding) still offers Go Home — so this check can fail
    assert(/Go Home/.test(read('components/errors/error-content.tsx')), 'control: the generic screen still has Go Home');
    return 'Questions 3 and 7 (reply-lost 9 not reported) · no Go Home';
  });

  console.log(`\nRESIL-MOCK: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();

// ---------------------------------------------------------------- in-memory service-role DB (RM-3 / RM-4)
// UNIQUE test_results.attempt_id and section_results (test_result_id, mock_section_id) enforced like Postgres (the
// check and the write are one step); upsert merges on the conflict key; async steps interleave; `failOnce` /
// `failAlways` inject a write error for a matching (table, op, payload).
function tick() {
  return new Promise((r) => setImmediate(r));
}
let seq = 0;
function newId() {
  return `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
}
function makeDb() {
  const t = { test_attempts: [], mock_tests: [], mock_sections: [], mock_questions: [], attempt_answers: [], test_results: [], section_results: [] };
  const db = { t, failOnce: null, failAlways: null };
  const dupSection = (p) => t.section_results.some((r) => r.test_result_id === p.test_result_id && r.mock_section_id === p.mock_section_id);
  const builder = (table) => {
    const f = [];
    const sorts = [];
    let op = 'select';
    let payload = null;
    let single = false;
    let maybe = false;
    let lim = null;
    let countOnly = false;
    const rows = () => t[table].filter((r) => f.every((p) => p(r)));
    const injected = () => {
      if (db.failAlways && db.failAlways(table, op, payload)) return true;
      if (db.failOnce && db.failOnce(table, op, payload)) {
        db.failOnce = null;
        return true;
      }
      return false;
    };
    const exec = async () => {
      await tick();
      if (op !== 'select' && injected()) return { data: null, error: { code: '08006', message: 'injected' } };
      if (op === 'insert' || op === 'upsert') {
        const list = Array.isArray(payload) ? payload : [payload];
        if (op === 'insert' && table === 'test_results' && list.some((p) => t.test_results.some((r) => r.attempt_id === p.attempt_id))) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        if (op === 'insert' && table === 'section_results' && list.some(dupSection)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        const made = [];
        for (const p of list) {
          const hit = op === 'upsert' && table === 'section_results' ? t.section_results.find((r) => r.test_result_id === p.test_result_id && r.mock_section_id === p.mock_section_id) : null;
          if (hit) Object.assign(hit, p);
          else {
            const row = { id: newId(), ...p };
            t[table].push(row);
            made.push(row);
          }
        }
        await tick();
        return { data: single || maybe ? made[0] : made, error: null };
      }
      if (op === 'update') {
        const hit = rows();
        hit.forEach((r) => Object.assign(r, payload));
        return { data: hit, error: null };
      }
      let out = rows();
      for (const s of [...sorts].reverse()) out = [...out].sort((a, b) => (String(a[s.k] ?? '') < String(b[s.k] ?? '') ? -1 : String(a[s.k] ?? '') > String(b[s.k] ?? '') ? 1 : 0) * (s.asc ? 1 : -1));
      if (countOnly) return { data: null, count: out.length, error: null };
      if (lim !== null) out = out.slice(0, lim);
      if (single) return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { message: 'single' } };
      if (maybe) return { data: out[0] ?? null, error: null };
      return { data: out, error: null };
    };
    const b = {
      select(_c, o) { if (o && o.count) countOnly = true; return b; },
      not(k, o, v) { f.push((r) => (o === 'is' ? (r[k] ?? null) !== v : true)); return b; },
      insert(p) { op = 'insert'; payload = p; return b; },
      upsert(p) { op = 'upsert'; payload = p; return b; },
      update(p) { op = 'update'; payload = p; return b; },
      eq(k, v) { f.push((r) => r[k] === v); return b; },
      is(k, v) { f.push((r) => (r[k] ?? null) === v); return b; },
      in(k, v) { f.push((r) => v.includes(r[k])); return b; },
      order(k, o) { sorts.push({ k, asc: !o || o.ascending !== false }); return b; },
      limit(n) { lim = n; return b; },
      single() { single = true; return b; },
      maybeSingle() { maybe = true; return b; },
      then(res, rej) { return exec().then(res, rej); },
    };
    return b;
  };
  db.from = (table) => builder(table);
  db.rpc = async () => ({ data: null, error: null });
  return db;
}
// a 2-section mock: 4 questions, +2 / −0.5; answers: Q1 correct, Q2 wrong, Q3 correct, Q4 unanswered (3.5)
function seedMock() {
  const mockId = newId();
  const secA = newId();
  const secB = newId();
  DB.t.mock_tests.push({ id: mockId, total_questions: 4, total_marks: 8, duration_minutes: 60, mock_templates: { id: 't', title: 'T', test_type: 'full_length' } });
  DB.t.mock_sections.push({ id: secA, mock_test_id: mockId, marks_per_question: 2, negative_mark: 0.5 }, { id: secB, mock_test_id: mockId, marks_per_question: 2, negative_mark: 0.5 });
  const qs = [secA, secA, secB, secB].map((sec, i) => {
    const id = newId();
    const opts = ['A', 'B', 'C', 'D'].map((k) => ({ id: `${id}-${k}`, option_key: k }));
    DB.t.mock_questions.push({ id, mock_test_id: mockId, mock_section_id: sec, question_version_id: `v${i}`, marks: 2, negative_mark: 0.5, question_versions: { id: `v${i}`, question_id: `q${i}`, question_answers: [{ correct_option_key: 'B' }], question_options: opts } });
    return id;
  });
  return { mockId, qs, sections: [secA, secB] };
}
function seedAttempt(m, { userId = 'u1', startedAt, status = 'in_progress', answers = ['B', 'C', 'B', null] }) {
  const id = newId();
  DB.t.test_attempts.push({ id, user_id: userId, mock_test_id: m.mockId, status, started_at: startedAt, submitted_at: null, time_taken_seconds: 0, is_practice: false, mock_tests: { duration_minutes: 60 } });
  answers.forEach((k, i) => DB.t.attempt_answers.push({ id: newId(), attempt_id: id, mock_question_id: m.qs[i], selected_option_key: k, time_spent_seconds: 30 }));
  return id;
}
function hoursAgo(h) {
  return new Date(Date.now() - h * 3600e3).toISOString();
}
