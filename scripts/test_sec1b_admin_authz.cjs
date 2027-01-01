/**
 * COURAGE LIBRARY — SEC-1B ADMIN AUTHORIZATION (FAIL-CLOSED) TEST SUITE
 *
 * Part 1  guard unit tests (resolveRole / requireAdmin / failure mapping).
 * Part 2  authz matrix: EVERY exported admin server action and admin API route handler × scenarios
 *         (a) anonymous, (b) student (no role), (c) user_metadata.role='admin' only,
 *         (d) student passing an admin's id as adminUserId, (e) staff, (f) admin.
 *         a–d must be denied BEFORE any DB/storage call; staff only where intended; admin allowed.
 * Part 3  static check: every exported admin action/handler calls the canonical guard before its
 *         first DB/storage/service call.
 * Part 4  failure test: with a DB that fails every call, no action that attempted a write returns
 *         success, and no raw DB error text reaches the result.
 * Part 5  (--live) real sessions of the permanent QA identities against the guard (no writes).
 *
 * Offline parts use mocks only: no network (fetch blocked), no pg, no DB.
 * Run: node scripts/test_sec1b_admin_authz.cjs [--live]
 */

require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const ARGS = new Set(process.argv.slice(2));

// R-M MFA-PIN (owner 2026-12-21, option 1): the mock parts model team sessions with scripts/lib/rbac-access-fixture.cjs
// (default AAL1). A runner with ADMIN_MFA_REQUIRED=true (dispatch admin_mfa=true) would force MFA on for those fake
// sessions and turn every "allowed" check into an MFA refusal, so this process clears the env for the mock parts.
// The MFA path keeps its own explicit checks (U-02b; SEC-1C U-08b/U-08c; ADMIN-MFA), and the runner's value is RESTORED before the live part,
// which uses the real QA sessions (AAL2 when the TOTP secrets are set).
const RUNNER_ADMIN_MFA = process.env.ADMIN_MFA_REQUIRED;
delete process.env.ADMIN_MFA_REQUIRED;
const restoreRunnerMfaEnv = () => { if (RUNNER_ADMIN_MFA === undefined) delete process.env.ADMIN_MFA_REQUIRED; else process.env.ADMIN_MFA_REQUIRED = RUNNER_ADMIN_MFA; };
const withForcedMfaEnv = async (fn) => { process.env.ADMIN_MFA_REQUIRED = 'true'; try { return await fn(); } finally { delete process.env.ADMIN_MFA_REQUIRED; } };
for (const k of Object.keys(process.env)) if (/^ADMIN_EMAILS$/.test(k)) delete process.env[k];

// ---------- TS transpile + @/ alias ----------
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;

// ---------- Scenario + recording mocks ----------
const ADMIN_ID = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STAFF_ID = 'aaaaaaaa-0000-4000-8000-00000000000b';
const STUDENT_ID = 'aaaaaaaa-0000-4000-8000-00000000000c';
const OWNER_ID = 'aaaaaaaa-0000-4000-8000-00000000000d';
// RBAC-FIX R-A: access comes from the team tables (migration 178), never from app_metadata / user_metadata. The fake
// database answers fn_my_access / fn_has_permission from this team (presets read from lib/auth/permissions.ts). The
// staff / admin users KEEP an app_metadata role on purpose: it must grant nothing by itself (U-01).
const { myAccess } = require('./lib/rbac-access-fixture.cjs');
const TEAM = { [OWNER_ID]: 'owner', [ADMIN_ID]: 'admin', [STAFF_ID]: 'staff' };
const MARKER = 'duplicate key value violates unique constraint "qa_sec1b_marker"';
const USERS = {
  anon: null,
  student: { id: STUDENT_ID, email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} },
  userMetaAdmin: { id: STUDENT_ID, email: 'student@courage-library.test', app_metadata: {}, user_metadata: { role: 'admin' } },
  staff: { id: STAFF_ID, email: 'staff@courage-library.test', app_metadata: { role: 'staff' }, user_metadata: {} },
  admin: { id: ADMIN_ID, email: 'admin@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} },
  owner: { id: OWNER_ID, email: 'owner@courage-library.test', app_metadata: {}, user_metadata: {} },
};
const state = { user: null, dbMode: 'ok', calls: { db: 0, writes: [], getUser: 0 } };
const resetCalls = () => (state.calls = { db: 0, writes: [], getUser: 0 });

function makeDb() {
  const WRITE_OPS = new Set(['insert', 'update', 'delete', 'upsert']);
  const failure = () => ({ data: null, error: { code: '23505', message: MARKER }, count: null });
  const builder = (table) => {
    const q = { table, ops: [] };
    const chain = {};
    const rec = (op) => (...args) => {
      q.ops.push(op);
      if (WRITE_OPS.has(op)) state.calls.writes.push(`${table}.${op}`);
      return chain;
    };
    ['select', 'eq', 'neq', 'in', 'not', 'or', 'lte', 'lt', 'gte', 'gt', 'order', 'limit', 'range', 'insert', 'update', 'delete', 'upsert', 'ilike', 'like', 'is', 'match', 'filter', 'contains', 'textSearch', 'returns'].forEach((op) => (chain[op] = rec(op)));
    const resolve = () => Promise.resolve(state.dbMode === 'fail' ? failure() : { data: null, error: null, count: 0 });
    chain.maybeSingle = resolve;
    chain.single = resolve;
    chain.csv = resolve;
    chain.then = (f, r) => resolve().then(f, r);
    return chain;
  };
  return {
    from: (t) => {
      state.calls.db++;
      return builder(t);
    },
    rpc: async (name, args) => {
      // the session's own access read (like getUser): not a data call
      if (name === 'fn_my_access' || name === 'fn_has_permission') {
        state.calls.getUser++;
        const a = myAccess(ROOT, state.user, TEAM);
        if (name === 'fn_my_access') return { data: a, error: null };
        return { data: Boolean(a && a.permissions.includes(args && args.p_key)), error: null };
      }
      state.calls.db++;
      state.calls.writes.push(`rpc:${name}`);
      return state.dbMode === 'fail' ? failure() : { data: null, error: null };
    },
    storage: {
      from: () => {
        state.calls.db++;
        const fail = async () => (state.dbMode === 'fail' ? { data: null, error: { message: MARKER } } : { data: null, error: null });
        return { upload: async () => (state.calls.writes.push('storage.upload'), fail()), download: fail, list: fail, remove: async () => (state.calls.writes.push('storage.remove'), fail()) };
      },
    },
    auth: {
      getUser: async () => {
        state.calls.getUser++;
        return { data: { user: state.user }, error: null };
      },
      admin: {
        listUsers: async () => (state.calls.db++, { data: { users: [] }, error: state.dbMode === 'fail' ? { message: MARKER } : null }),
        updateUserById: async () => (state.calls.db++, state.calls.writes.push('auth.updateUser'), { data: null, error: state.dbMode === 'fail' ? { message: MARKER } : null }),
        getUserById: async () => (state.calls.db++, { data: { user: null }, error: null }),
        deleteUser: async () => (state.calls.db++, state.calls.writes.push('auth.deleteUser'), { data: null, error: null }),
        createUser: async () => (state.calls.db++, state.calls.writes.push('auth.createUser'), { data: { user: null }, error: null }),
      },
    },
  };
}
let sessionOverride = null; // Part 5 swaps in a real signed-in client
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => sessionOverride || makeDb(),
    createAdminServerSupabaseClient: () => makeDb(),
    createPublicServerSupabaseClient: () => makeDb(),
  },
  pg: {
    Client: class {
      async connect() { state.calls.db++; throw new Error('pg disabled in SEC-1B tests'); }
      async query() { state.calls.db++; throw new Error('pg disabled in SEC-1B tests'); }
      async end() {}
      on() {}
    },
    Pool: class {
      async connect() { state.calls.db++; throw new Error('pg disabled in SEC-1B tests'); }
      async query() { state.calls.db++; throw new Error('pg disabled in SEC-1B tests'); }
      async end() {}
      on() {}
    },
  },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return originalLoad.call(this, request, parent, isMain);
};
const realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  state.calls.db++;
  throw new Error('network disabled in SEC-1B tests');
};
if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};

// ---------- Harness ----------
let passed = 0;
let failed = 0;
const lines = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    lines.push(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2000)}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
const ACTION_FILES = [
  ...walk(path.join(ROOT, 'app/(site)/admin')).filter((f) => /actions\.ts$/.test(f)),
  ...['actions/admin-exam-knowledge.actions.ts', 'actions/exam-knowledge-import.actions.ts', 'actions/exam-knowledge-prompt.actions.ts', 'actions/question-factory.actions.ts'].map((f) => path.join(ROOT, f)),
].map(rel);
const ROUTE_FILES = walk(path.join(ROOT, 'app/api/admin')).filter((f) => /route\.ts$/.test(f)).map(rel);
// Routes that also accept a non-session credential (documented in the SEC-1B report).
const BEARER_ROUTES = new Set(['app/api/admin/current-affairs/import/route.ts']);
// Intended staff exclusions (admin only).
// Q1 architect ruling (SEC-1B): admin-only handlers. Staff must be FORBIDDEN on exactly this set.
const ADAPTIVE_ADMIN_ONLY = ['updateAdaptiveGlobalStatusAction', 'toggleAdaptiveEmergencyAction', 'updateAdaptiveSafetyLimitsAction', 'createAdaptiveAlgorithmVersionAction', 'activateAdaptiveAlgorithmVersionAction', 'saveAdaptiveConfigAction', 'updateEstimatorConfigAction', 'updateCATConfigAction', 'updateStoppingConfigAction', 'updatePersonalizationConfigAction'];
const ADMIN_ONLY = new Set([
  'app/(site)/admin/live-tests/intelligence/actions.ts#getCandidateDrillDownAction',
  ...['updateGlobalPremiumConfigAction', 'setExamPremiumAvailabilityAction', 'setTestTypeAvailabilityAction', 'updateGeneratorPolicyAction', 'searchCandidateAction', 'grantPromotionalPassAction', 'revokeEntitlementAction', 'updateCustomLimitsAction', 'toggleTestSeriesStatusAction', 'updateMockCuratedStatusAction'].map((n) => `app/(site)/admin/premium/actions.ts#${n}`),
  ...['createRewardAction', 'updateRewardAction', 'toggleRewardActiveAction', 'updateRedemptionStatusAction', 'uploadRewardImageAction'].map((n) => `app/(site)/admin/rewards/actions.ts#${n}`),
  // EXAM-PUBLISH-ADMIN-ONLY (owner, 15 Dec 2026): publishing (making live) joins archive / delete
  ...['publishExamAction', 'archiveExamAction', 'evaluateExamDeletionEligibilityAction', 'deleteExamDraftAction'].map((n) => `app/(site)/admin/exams/actions.ts#${n}`),
  // REVIEW-STUDENT-FIXPACK F16 (owner, 17 Dec 2026): fast review — "Approve all seen" and bulk Publish are admin only
  ...['qfApproveAllSeenAction', 'qfBulkPublishAction'].map((n) => `actions/question-factory.actions.ts#${n}`),
  // EXAM-LOGO-1: logos and conducting bodies are admin only (staff see them read-only)
  ...['uploadOrgLogoAction', 'removeOrgLogoAction', 'uploadExamLogoOverrideAction', 'removeExamLogoOverrideAction', 'createConductingOrgAction', 'createConductingOrgWithLogoAction', 'uploadCategoryIconAction', 'removeCategoryIconAction', 'saveCategoryAction', 'deleteCategoryAction'].map((n) => `app/(site)/admin/exams/logo-actions.ts#${n}`),
  ...['addGalleryPhotoAction', 'updateGalleryPhotoAction', 'moveGalleryPhotoAction', 'removeGalleryPhotoAction'].map((n) => `app/(site)/admin/system/photo-actions.ts#${n}`), // HOME-1 (130): the library gallery
  ...['uploadBrandAssetAction', 'removeBrandAssetAction'].map((n) => `app/(site)/admin/system/brand-actions.ts#${n}`), // HOME-1 (131): brand settings
  'app/(site)/admin/system/mastery-actions.ts#saveTopicMasteryRulesAction', // TOPIC-MASTERY-1b D4 (owner 1 Jan 2027): the topic mastery rules need adaptive.configure (admin only)
  // CA-1: Hindi name / subject type / state code, aliases, move and merge are structural writes too (admin only)
  ...['createTaxonomyNodeAction', 'renameTaxonomyNodeAction', 'setTaxonomyNodeActiveAction', 'reorderTaxonomyNodesAction', 'updateTaxonomyDetailsAction', 'addTaxonomyAliasAction', 'removeTaxonomyAliasAction', 'moveTaxonomyNodeAction', 'mergeTaxonomyNodesAction'].map((n) => `app/(site)/admin/taxonomy/actions.ts#${n}`),
  ...ADAPTIVE_ADMIN_ONLY.map((n) => `app/(site)/admin/adaptive/actions.ts#${n}`),
  ...ADAPTIVE_ADMIN_ONLY.map((n) => `app/(site)/admin/actions.ts#${n}`),
  'app/api/admin/current-affairs/import/route.ts#POST', // session path; bearer path unchanged
  'app/api/admin/reports/update-status/route.ts#POST', // F2 (#79): question reports are admin-only
  // SEC-1D (decision #16 update): PII pages' actions — gamification + billing.
  'app/(site)/admin/gamification/actions.ts#updateRewardPolicyAction',
  // PAY-1 B1: createSubscriptionPlanAction (legacy plans) retired
  // GAP2-4b: publishing / archiving a syllabus is admin-only (staff draft only)
  'app/(site)/admin/syllabus/actions.ts#publishSyllabusVersionAction',
  'app/(site)/admin/syllabus/actions.ts#archiveSyllabusVersionAction',
  // CA-2: the syllabus intake writes the master tree (aliases, new nodes) → admin only
  // CA-3: lesson blocks (draft + publish) → admin only
  ...['saveLessonDraftAction', 'publishLessonAction', 'saveGeneratedLessonAction', 'saveTranslationDraftAction'].map((n) => `app/(site)/admin/lessons/actions.ts#${n}`),
  ...['savePromptDraftAction', 'activatePromptAction'].map((n) => `app/(site)/admin/prompts/actions.ts#${n}`), // CA-4
  // CA-7: the course launch / pause, exam notes and the INTERNAL node flag are owner actions → admin only
  ...['setCourseLaunchAction', 'saveExamNoteDraftAction', 'publishExamNoteAction', 'examNotePromptAction'].map((n) => `app/(site)/admin/lessons/actions.ts#${n}`),
  'app/(site)/admin/taxonomy/actions.ts#setTaxonomyNodeInternalAction',
  'app/(site)/admin/taxonomy/actions.ts#setTaxonomyContentSourceAction', // SYLLABUS-UI-1: admin only
  'app/(site)/admin/taxonomy/actions.ts#setTaxonomyLessonAtTopicAction', // SEO-TOPIC-CANON-1: admin only
  'app/(site)/admin/taxonomy/actions.ts#loadTaxonomyNodeInfoAction', // ADMIN-UX-10 (owner): admin only — a read, but the master tree page is admin only (SEC-1C); staff refused
  'app/(site)/admin/syllabus/map/actions.ts#createMapSessionAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#decideMapItemAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#setMapOutlineAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#setMapWeightageAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#importMapSessionAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#discardMapSessionAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  'app/(site)/admin/syllabus/map/actions.ts#publishMapStagesAction', // SYLLABUS-MAP-1 B2: admin only (writes the master tree)
  ...['createIntakeAction', 'addIntakeCycleAction', 'decideIntakeItemAction', 'importIntakeAction', 'discardIntakeAction', 'bulkIntakeAction', 'undoIntakeBulkAction'].map((n) => `app/(site)/admin/syllabus/intake/actions.ts#${n}`),
  // EXAM-INTAKE-1 E2: exam-by-exam syllabus (decisions write the master tree) — admin only
  ...['openExamDraftAction', 'createSubjectPasteAction', 'decideExamItemAction', 'bulkExamItemsAction', 'undoExamBulkAction', 'setExamOutlineAction', 'addSubjectToExamAction', 'discardSubjectPasteAction'].map((n) => `app/(site)/admin/syllabus/exams/actions.ts#${n}`),
  // F9-B: library Pro grants are admin-only (staff cannot grant Pro)
  // PAY-1 B2a: the access policy (Free & Pro) is admin-only
  'app/(site)/admin/access/actions.ts#setAccessPolicyAction',
  'app/(site)/admin/access/actions.ts#clearAccessPolicyAction',
  'app/(site)/admin/access/actions.ts#setPaywallAction',
  'app/(site)/admin/access/actions.ts#setFreeLimitsAction', // MOCK-RULES 2a (193): the Free limits switch
  // PAY-1 B6: recording a refund reason (before a dashboard refund) is admin-only
  'app/(site)/admin/payments/actions.ts#recordRefundApprovalAction',
  'app/(site)/admin/pro-library/actions.ts#grantLibraryProAction',
  'app/(site)/admin/pro-library/actions.ts#revokeLibraryProAction',
  // ADMIN-UX-13 (owner decision 5): the Students panel + member search return e-mails and activity — admin only
  'app/(site)/admin/students/actions.ts#getStudentDetailAction',
  'app/(site)/admin/students/actions.ts#searchMembersAction',
]);
// RBAC-FIX R-A (design §2, owner 20 Dec 2026): what the Staff preset no longer has (all else as before; it gains nothing).
const RA_ADAPTIVE_READS = ['getItemCalibrationDetailAction', 'getAttemptAbilityDetailAction', 'getCATConfigAction', 'getCATHealthAction', 'getItemInformationExplorerAction', 'getStoppingConfigAction', 'getStoppingHealthAction', 'getPersonalizationConfigAction', 'getPersonalizationHealthAction', 'getAdaptiveOverviewAction', 'getCandidateIntelligenceAction', 'getCandidateAdaptiveDetailAction', 'getItemIntelligenceAction', 'getCATIntelligenceAction', 'getAbilityIntelligenceAction', 'getStoppingIntelligenceAction', 'getPersonalizationIntelligenceAction', 'getAlgorithmComparisonAction', 'getAdaptiveHealthAction', 'getDataQualityDiagnosticsAction', 'getAttemptDiagnosticsAction'];
// Owner-only keys (lib/auth/permissions.ts): no role holds them — the Admin preset (the QA admin) is refused too.
const OWNER_ONLY = new Set([
  ...['setAccessPolicyAction', 'clearAccessPolicyAction', 'setPaywallAction', 'setFreeLimitsAction'].map((n) => `app/(site)/admin/access/actions.ts#${n}`), // pricing.manage (MOCK-RULES 2a: + the owner-only Free limits switch)
  ...['deletePatternAction', 'deleteSectionAction'].map((n) => `app/(site)/admin/actions.ts#${n}`), // mocks.delete
  'app/(site)/admin/actions.ts#deleteQuestionAction', // questions.delete
  ...['publishExamAction', 'archiveExamAction', 'evaluateExamDeletionEligibilityAction', 'deleteExamDraftAction'].map((n) => `app/(site)/admin/exams/actions.ts#${n}`), // exams.*
  'app/(site)/admin/payments/actions.ts#recordRefundApprovalAction', // payments.refund
  ...['updateGlobalPremiumConfigAction', 'setExamPremiumAvailabilityAction', 'setTestTypeAvailabilityAction', 'updateGeneratorPolicyAction', 'toggleTestSeriesStatusAction', 'updateMockCuratedStatusAction'].map((n) => `app/(site)/admin/premium/actions.ts#${n}`), // pricing.manage
  ...['searchCandidateAction', 'grantPromotionalPassAction', 'revokeEntitlementAction', 'updateCustomLimitsAction'].map((n) => `app/(site)/admin/premium/actions.ts#${n}`), // pro.grant
  ...['grantLibraryProAction', 'revokeLibraryProAction'].map((n) => `app/(site)/admin/pro-library/actions.ts#${n}`), // pro.grant
  'app/api/admin/current-affairs/articles/[id]/route.ts#DELETE', // current_affairs.delete
  // RBAC-RB (owner brief 20 Dec 2026): Settings › Team & roles — roles.manage
  ...['findTeamAccountAction', 'addTeamMemberAction', 'setTeamMemberRoleAction', 'removeTeamMemberAction', 'saveTeamRoleAction', 'archiveTeamRoleAction'].map((n) => `app/(site)/admin/team/actions.ts#${n}`),
]);
const STAFF_DENY = new Set([
  ...ADMIN_ONLY,
  ...OWNER_ONLY,
  'app/(site)/admin/actions.ts#createInstituteAction', // institutes.manage leaves Staff
  'app/(site)/admin/actions.ts#createCourseAction', // dormant (FEATURE_COURSES): courses.launch
  ...RA_ADAPTIVE_READS.flatMap((n) => [`app/(site)/admin/actions.ts#${n}`, `app/(site)/admin/adaptive/actions.ts#${n}`]), // adaptive.view leaves Staff
  ...['getMacroCompetitionOverviewAction', 'getEventCompetitionIntelligenceAction', 'getCrossEventComparisonAction'].map((n) => `app/(site)/admin/live-tests/intelligence/actions.ts#${n}`), // analytics.view leaves Staff
]);
// Commit-only flips (preview / dry-run stay staff): checked separately in B-01.
const COMMIT_ONLY = new Set(['app/(site)/admin/actions.ts#executeBulkImportAction', 'app/(site)/admin/actions.ts#importBulkQuestionsAction']);

const withTimeout = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve({ __timeout: true }), ms))]);
function poison(adminId) {
  const target = function () {};
  const handler = {
    get(_t, prop) {
      if (prop === 'adminUserId' || prop === 'userId' || prop === 'actorId') return adminId;
      if (prop === Symbol.toPrimitive) return () => 'x';
      if (prop === 'then') return undefined;
      if (prop === Symbol.iterator) return function* () {};
      if (prop === 'length') return 0;
      if (prop === 'get') return (k) => (k === 'adminUserId' ? adminId : 'x');
      return proxy;
    },
    apply() {
      return proxy;
    },
  };
  const proxy = new Proxy(target, handler);
  return proxy;
}
function fakeRequest(adminId) {
  const headers = new Headers({ 'content-type': 'application/json' });
  return {
    url: 'http://localhost/api/admin/test?q=x&type=all',
    method: 'POST',
    headers,
    nextUrl: new URL('http://localhost/api/admin/test?q=x&type=all'),
    json: async () => ({ adminUserId: adminId, versionId: 'v1' }),
    text: async () => '{}',
    formData: async () => new FormData(),
  };
}
const AUTH_CODES = new Set(['UNAUTHORIZED', 'FORBIDDEN']);
function classify(kind, res, threw) {
  if (threw) return threw.name === 'AuthorizationError' ? `DENIED(throw:${threw.code})` : 'ALLOWED(threw)';
  if (res && res.__timeout) return 'ALLOWED(timeout)';
  if (kind === 'route') {
    const st = res && typeof res.status === 'number' ? res.status : 0;
    return st === 401 || st === 403 ? `DENIED(${st})` : `ALLOWED(${st})`;
  }
  if (res && res.ok === false && AUTH_CODES.has(res.error)) return `DENIED(${res.error})`;
  if (res && res.success === false && AUTH_CODES.has(res.code)) return `DENIED(${res.code})`;
  return 'ALLOWED';
}
async function invoke(entry, scenarioUser, opts = {}) {
  state.user = scenarioUser;
  state.dbMode = opts.dbMode || 'ok';
  resetCalls();
  const adminId = opts.adminId || ADMIN_ID;
  let res;
  let threw = null;
  try {
    if (entry.kind === 'route') res = await withTimeout(entry.fn(fakeRequest(adminId), { params: Promise.resolve({ id: 'x', versionId: 'x', nodeId: 'x' }) }), 3000);
    else res = await withTimeout(entry.fn(poison(adminId), poison(adminId), poison(adminId)), 3000);
  } catch (e) {
    threw = e;
  }
  return { verdict: classify(entry.kind, res, threw), res, threw, calls: { ...state.calls, writes: [...state.calls.writes] } };
}

// ---------- Part 1: guard unit ----------
async function part1() {
  const G = require(path.join(ROOT, 'lib/auth/require-admin.ts'));
  await test('U-01 access only from the team tables: app_metadata.role / user_metadata.role / ADMIN_EMAILS grant nothing (#60, RBAC-FIX)', async () => {
    const outcome = async (user) => {
      state.user = user;
      try {
        await G.requireAdmin({ permission: 'questions.view' });
        return 'ok';
      } catch (e) {
        return e instanceof G.AuthorizationError ? e.code : `other:${e.message}`;
      }
    };
    assert(!('resolveRole' in G), 'resolveRole must be gone');
    const roleOnly = { id: 'aaaaaaaa-0000-4000-8000-0000000000ee', email: 'x@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: { role: 'admin' } };
    assert((await outcome(roleOnly)) === 'FORBIDDEN', 'an app_metadata admin outside the team tables must be FORBIDDEN');
    process.env.ADMIN_EMAILS = 'Student@Courage-Library.test';
    try {
      assert((await outcome(USERS.student)) === 'FORBIDDEN', 'an email listed in ADMIN_EMAILS must not grant access');
    } finally {
      delete process.env.ADMIN_EMAILS;
    }
  });
  await test('U-02 requireAdmin: anon → UNAUTHORIZED; student/user_metadata → FORBIDDEN; each preset only its keys; Owner all', async () => {
    const outcome = async (user, permission) => {
      state.user = user;
      try {
        const ctx = await G.requireAdmin({ permission });
        return `ok:${ctx.isOwner ? 'owner' : 'team'}:${ctx.userId}`;
      } catch (e) {
        return e instanceof G.AuthorizationError ? e.code : `other:${e.message}`;
      }
    };
    assert((await outcome(null, 'questions.view')) === 'UNAUTHORIZED');
    assert((await outcome(USERS.student, 'questions.view')) === 'FORBIDDEN');
    assert((await outcome(USERS.userMetaAdmin, 'questions.view')) === 'FORBIDDEN');
    assert((await outcome(USERS.staff, 'students.view_basic')) === 'FORBIDDEN', 'staff: no student data');
    assert((await outcome(USERS.staff, 'questions.view')) === `ok:team:${STAFF_ID}`);
    assert((await outcome(USERS.staff, ['students.view_basic', 'questions.view'])) === `ok:team:${STAFF_ID}`, 'a list is any-of');
    assert((await outcome(USERS.admin, 'students.view_basic')) === `ok:team:${ADMIN_ID}`);
    assert((await outcome(USERS.admin, 'pro.grant')) === 'FORBIDDEN', 'the Admin preset holds no owner-only key');
    assert((await outcome(USERS.owner, 'pro.grant')) === `ok:owner:${OWNER_ID}`);
    assert(G.requireAdmin.length <= 1 && !/userId/.test(G.requireAdmin.toString().split(')')[0]), 'requireAdmin must not accept a user id');
    let threw = null;
    try { await G.requireAdmin(); } catch (e) { threw = e; }
    assert(threw, 'requireAdmin without a permission must not authorize');
  });
  await test('U-02b MFA-PIN NEGATIVE CONTROL: env forced on (fixture AAL1) → staff / admin / Owner refused with the MFA message, so every "allowed" check would fail without the pin; mock parts run with the env cleared', async () => {
    const cleared = process.env.ADMIN_MFA_REQUIRED === undefined;
    const outcome = async (user, permission) => {
      state.user = user;
      try { const ctx = await G.requireAdmin({ permission }); return 'ok:' + (ctx.isOwner ? 'owner' : 'team'); }
      catch (e) { return e instanceof G.AuthorizationError ? e.code + (/Two-step/.test(e.message) ? ':mfa' : '') : 'other'; }
    };
    const r = await withForcedMfaEnv(async () => [await outcome(USERS.staff, 'questions.view'), await outcome(USERS.admin, 'questions.view'), await outcome(USERS.owner, 'payments.view'), await outcome(USERS.student, 'questions.view')]);
    const unforced = await outcome(USERS.staff, 'questions.view');
    const after = process.env.ADMIN_MFA_REQUIRED === undefined;
    assert(cleared && after && r[0] === 'FORBIDDEN:mfa' && r[1] === 'FORBIDDEN:mfa' && r[2] === 'FORBIDDEN:mfa' && r[3] === 'FORBIDDEN' && unforced === 'ok:team', JSON.stringify({ cleared, after, forced: r, unforced }));
  });
  await test('U-03 session errors fail closed', async () => {
    MOCKS['@/lib/supabase/server'].createServerSupabaseClient = async () => ({ auth: { getUser: async () => { throw new Error('boom'); } } });
    try {
      const r = await G.guardAdminAction({ permission: 'team.dashboard' });
      assert(r.ok === false && r.error === 'UNAUTHORIZED');
    } finally {
      MOCKS['@/lib/supabase/server'].createServerSupabaseClient = async () => sessionOverride || makeDb();
    }
  });
  await test('U-04 failure mapping: DB errors → DB_ERROR generic (no raw text); app errors → VALIDATION; route statuses', async () => {
    const db = G.toActionFailure('t', { code: '23505', message: MARKER });
    assert(db.error === 'DB_ERROR' && !db.message.includes('qa_sec1b_marker') && db.ok === false && db.success === false);
    const v = G.toActionFailure('t', new Error('Unit title is required.'));
    assert(v.error === 'VALIDATION' && v.message === 'Unit title is required.');
    const a = G.toActionFailure('t', new G.AuthorizationError('FORBIDDEN'));
    assert(a.error === 'FORBIDDEN');
    assert(G.dbFailure('t', { code: 'XX000' }).error === 'DB_ERROR');
    assert(G.toRouteErrorResponse('t', { code: '23505', message: MARKER }).status === 500);
    assert(G.toRouteErrorResponse('t', new Error('Bad input')).status === 400);
  });
  await test('U-05 AdminContentStudioService.requireAdminAuth ignores a caller-supplied id (bypass removed)', async () => {
    const { AdminContentStudioService } = require(path.join(ROOT, 'services/admin-content-studio.service.ts'));
    state.user = USERS.student;
    let threw = null;
    try {
      await AdminContentStudioService.requireAdminAuth('x', ADMIN_ID);
    } catch (e) {
      threw = e;
    }
    assert(threw && threw.name === 'AuthorizationError' && threw.code === 'FORBIDDEN', 'student + admin id must be FORBIDDEN');
    state.user = USERS.admin;
    const ok = await AdminContentStudioService.requireAdminAuth('x', STUDENT_ID);
    assert(ok.userId === ADMIN_ID, 'actor id must come from the session, not the argument');
    state.user = USERS.student;
    resetCalls();
    let t2 = null;
    try {
      await AdminContentStudioService.reviewVersion({ versionId: 'v', decision: 'APPROVED', adminUserId: ADMIN_ID });
    } catch (e) {
      t2 = e;
    }
    assert(t2 && t2.code === 'FORBIDDEN' && state.calls.writes.length === 0, 'reviewVersion with a passed adminUserId must not authorize');
  });
  await test('U-06 AdminService.checkIsAdminOrStaff decides through the team access read (getAccess), not a role', async () => {
    const src = read('services/admin.service.ts');
    const i = src.indexOf('static async checkIsAdminOrStaff(');
    const body = src.slice(i, src.indexOf('\n  }\n', i)).replace(/^\s*\/\/.*$/gm, '');
    assert(i > 0 && /const s = await getAccess\(\);/.test(body) && /s\.access\.isTeam && s\.access\.mfaOk/.test(body) && !/app_metadata|\.role\b|resolveRole/.test(body) && !/resolveRole/.test(src));
  });
}

// ---------- load every admin entry ----------
function loadEntries() {
  const entries = [];
  const loadErrors = [];
  for (const f of ACTION_FILES) {
    try {
      const mod = require(path.join(ROOT, f));
      for (const [name, fn] of Object.entries(mod)) if (typeof fn === 'function') entries.push({ file: f, name, fn, kind: 'action' });
    } catch (e) {
      loadErrors.push(`${f}: ${String(e.message).slice(0, 160)}`);
    }
  }
  for (const f of ROUTE_FILES) {
    try {
      const mod = require(path.join(ROOT, f));
      for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) if (typeof mod[m] === 'function') entries.push({ file: f, name: m, fn: mod[m], kind: 'route' });
    } catch (e) {
      loadErrors.push(`${f}: ${String(e.message).slice(0, 160)}`);
    }
  }
  return { entries, loadErrors };
}

const matrix = { counts: {}, rows: [] };
const FLAGS = ['FEATURE_ADAPTIVE', 'FEATURE_LIVE_TESTS', 'FEATURE_PSYCHOMETRICS', 'FEATURE_BATTLES', 'FEATURE_COURSES']; // GAP2-2b: + COURSES
const setFlags = (on) => {
  FLAGS.forEach((k) => (on ? (process.env[k] = 'true') : delete process.env[k]));
  // LIVE-CERT-KEY-GUARD: LIVE_TESTS is on only with a valid signing key (test-only value)
  if (on) process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1 = require('crypto').randomBytes(24).toString('hex'); // random per run (test-only constants are refused)
  else delete process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1;
};

// Quarantined (feature-gated) actions keep the DRIFT-1c order: gate first, canonical guard right after.
async function part2q(entries) {
  setFlags(false);
  const gated = entries.filter((e) => {
    if (e.kind !== 'action') return false;
    const src = read(e.file);
    const start = src.indexOf(`export async function ${e.name}(`);
    if (start < 0) return false;
    const next = src.indexOf('\nexport ', start + 10);
    const body = src.slice(start, next < 0 ? undefined : next);
    return /featureDisabledActionResult\(/.test(body);
  });
  const bad = [];
  for (const e of gated) {
    for (const [label, user] of Object.entries(USERS)) {
      const r = await invoke(e, user);
      const res = r.res || {};
      if (!(res.code === 'FEATURE_DISABLED' && r.calls.db === 0 && r.calls.getUser === 0 && r.calls.writes.length === 0)) bad.push(e.file + '#' + e.name + ' [' + label + '] → ' + JSON.stringify(res).slice(0, 80));
    }
  }
  await test('Q-01 flags OFF: every gated action returns FEATURE_DISABLED with zero DB/session calls in every scenario (' + gated.length + ' actions × ' + Object.keys(USERS).length + ')', async () => {
    assert(gated.length >= 90 && bad.length === 0, bad.slice(0, 20).join('\n') || 'only ' + gated.length + ' gated actions');
  });
  setFlags(true); // the matrix below exercises the guard behind every gate
}
async function part2(entries, loadErrors) {
  await test(`M-00 every admin action file and route loads (${ACTION_FILES.length} action files, ${ROUTE_FILES.length} route files, ${entries.length} entries)`, async () => {
    assert(loadErrors.length === 0, loadErrors.join('\n'));
    assert(entries.length >= 250, `only ${entries.length} entries`);
  });
  const scenarios = [
    ['a-anonymous', USERS.anon, 'deny'],
    ['b-student', USERS.student, 'deny'],
    ['c-user_metadata-admin', USERS.userMetaAdmin, 'deny'],
    ['d-student+adminUserId', USERS.student, 'deny'],
    ['e-staff', USERS.staff, 'staff'],
    ['f-admin', USERS.admin, 'admin'],
    ['g-owner', USERS.owner, 'allow'],
  ];
  for (const [label, user, expect] of scenarios) {
    const bad = [];
    let ok = 0;
    for (const e of entries) {
      const key = `${e.file}#${e.name}`;
      const bearerAnon = BEARER_ROUTES.has(e.file);
      const r = await invoke(e, user, { adminId: ADMIN_ID });
      const denied = r.verdict.startsWith('DENIED');
      let want = expect;
      if (expect === 'staff') want = STAFF_DENY.has(key) ? 'deny' : 'allow'; // COMMIT_ONLY: staff allowed here (preview args); B-01 checks commit
      if (expect === 'admin') want = OWNER_ONLY.has(key) ? 'deny' : 'allow';
      let good;
      if (want === 'deny') good = denied && r.calls.db === 0 && r.calls.writes.length === 0;
      else good = !denied && r.calls.getUser > 0;
      if (want === 'deny' && bearerAnon) good = denied && r.calls.writes.length === 0; // bearer check precedes the session guard
      matrix.rows.push({ key, scenario: label, verdict: r.verdict, db: r.calls.db, writes: r.calls.writes.length });
      if (good) ok++;
      else bad.push(`${key} → ${r.verdict} (db ${r.calls.db}, writes ${r.calls.writes.join(',') || 0}, getUser ${r.calls.getUser})`);
    }
    matrix.counts[label] = `${ok}/${entries.length}`;
    await test(`M-${label}: ${expect === 'deny' ? 'denied before any DB call' : expect === 'staff' ? 'Staff preset: allowed except admin-only + R-A removals' : expect === 'admin' ? 'Admin preset: allowed except owner-only' : 'allowed'} (${ok}/${entries.length})`, async () => {
      assert(bad.length === 0, bad.slice(0, 40).join('\n') + (bad.length > 40 ? `\n… ${bad.length - 40} more` : ''));
    });
  }
}

// ---------- Part 3: static guard check ----------
const GUARD_RE = /\b(guardAdminAction|guardAdminRoute|requireAdmin)\s*\(/;
const FIRST_EFFECT_RE = /\.from\(\s*['"`]|\.rpc\(|\.storage\b|create(Admin|Public)?Server(Supabase)?Client\(|new Client\(|db\.query\(|getLearningArtifactStorage\(|\b[A-Z]\w+(Service|Engine|Importer|Builder|Orchestrator)\.\w+\(/;
async function part3() {
  const offenders = [];
  let checked = 0;
  for (const f of [...ACTION_FILES, ...ROUTE_FILES]) {
    const src = read(f);
    const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    sf.forEachChild((n) => {
      const isExport = n.modifiers && n.modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!isExport) return;
      const fns = [];
      if (ts.isFunctionDeclaration(n) && n.name && n.body) fns.push([n.name.text, n.body]);
      if (ts.isVariableStatement(n)) n.declarationList.declarations.forEach((d) => d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) && fns.push([d.name.getText(sf), d.initializer.body]));
      for (const [name, body] of fns) {
        if (ROUTE_FILES.includes(f) && !/^(GET|POST|PUT|PATCH|DELETE)$/.test(name)) continue;
        checked++;
        const text = body.getText(sf);
        const g = GUARD_RE.exec(text);
        const eff = FIRST_EFFECT_RE.exec(text);
        if (BEARER_ROUTES.has(f)) {
          if (!g || !/validateBearerToken\(/.test(text)) offenders.push(`${f}#${name}: bearer route without guard fallback`);
          continue;
        }
        if (!g || (eff && eff.index < g.index)) offenders.push(`${f}#${name}: ${g ? `"${eff[0]}" before guard` : 'no canonical guard'}`);
      }
    });
  }
  await test(`S-01 static: every exported admin action/handler calls the canonical guard before any DB/service call (${checked} checked)`, async () => {
    assert(checked >= 250 && offenders.length === 0, offenders.join('\n') || `only ${checked} checked`);
  });
  await test('S-02 static: no caller-supplied identity authorizes; no ignored/legacy checks in admin actions', async () => {
    const cs = read('services/admin-content-studio.service.ts');
    assert(!/if \(adminUserId\)\s*\{?\s*return/.test(cs), 'requireAdminAuth bypass still present');
    const offenders = [...ACTION_FILES, ...ROUTE_FILES].filter((f) => /AdminService\.checkIsAdminOrStaff\(\)/.test(read(f)));
    assert(offenders.length === 0, `legacy check still in: ${offenders.join(', ')}`);
  });
  await test('S-03 static: in-memory write fallbacks removed', async () => {
    const files = ['services/admin-content-studio.service.ts', 'services/learning-document.service.ts', 'services/curriculum-coverage.service.ts', 'services/ai/structured-content-importer.service.ts'];
    for (const f of files) {
      const s = read(f);
      assert(!/versionCache|getCachedVersion|updateCachedVersion|cacheVersion\(|mock-mapping-1/.test(s), `${f} still has an in-memory fallback`);
    }
    assert(!/catch \{\s*\/\/ Non-blocking fallback/.test(read('services/admin-current-affairs.service.ts')), 'CA audit failure still swallowed');
    assert(/persistErrors/.test(read('services/exam-onboarding/exam-onboarding-importer.service.ts')), 'importer persistence failures not surfaced');
    assert(/if \(error\) throw error;/.test(read('services/exam-onboarding/exam-onboarding.service.ts')), 'deleteExamPost failure not surfaced');
  });
  await test('S-04 static: admin routes never echo raw error text', async () => {
    const leaks = ROUTE_FILES.filter((f) => /NextResponse\.json\([^;]*\b(e|err|error)\??\.message/.test(read(f)));
    assert(leaks.length === 0, leaks.join(', '));
  });
}

// ---------- Part 4: failure test ----------
// ---------- Part 3b: Q1 commit-only flips + Current Affairs ingestion boundary ----------
async function part3b(entries) {
  const byKey = new Map(entries.map((e) => [`${e.file}#${e.name}`, e]));
  await test('B-01 bulk imports: staff FORBIDDEN on commit, allowed on preview / dry-run; admin allowed on commit', async () => {
    const exec = byKey.get('app/(site)/admin/actions.ts#executeBulkImportAction').fn;
    const qimp = byKey.get('app/(site)/admin/actions.ts#importBulkQuestionsAction').fn;
    const run = async (user, fn) => {
      state.user = user;
      resetCalls();
      try {
        return await withTimeout(fn(), 3000);
      } catch (e) {
        return { thrown: e.message };
      }
    };
    const denied = (r) => r && r.ok === false && r.error === 'FORBIDDEN';
    assert(denied(await run(USERS.staff, () => exec({ entity: 'questions', mode: 'commit', records: [] }))), 'staff commit (bulk content) must be FORBIDDEN');
    assert(denied(await run(USERS.staff, () => qimp([], 'commit'))), 'staff commit (bulk questions) must be FORBIDDEN');
    assert(!denied(await run(USERS.staff, () => exec({ entity: 'questions', mode: 'preview', records: [] }))), 'staff preview must be allowed');
    assert(!denied(await run(USERS.staff, () => qimp([], 'dry-run'))), 'staff dry-run must be allowed');
    assert(!denied(await run(USERS.admin, () => exec({ entity: 'questions', mode: 'commit', records: [] }))), 'admin commit must be allowed');
  });

  const route = (p) => require(path.join(ROOT, p));
  const importRoute = route('app/api/admin/current-affairs/import/route.ts');
  const approveRoute = route('app/api/admin/current-affairs/articles/[id]/approve/route.ts');
  const publishRoute = route('app/api/admin/current-affairs/articles/[id]/publish/route.ts');
  const { CurrentAffairsImportService } = require(path.join(ROOT, 'services/current-affairs-import.service.ts'));
  const { AdminCurrentAffairsService } = require(path.join(ROOT, 'services/admin-current-affairs.service.ts'));
  const spies = { importDraft: 0, approve: 0, publish: 0, compile: 0 };
  const orig = { importDraft: CurrentAffairsImportService.importDraft, approveDraft: AdminCurrentAffairsService.approveDraft, compileAndPublish: AdminCurrentAffairsService.compileAndPublish, compileVersion: AdminCurrentAffairsService.compileVersion };
  CurrentAffairsImportService.importDraft = async () => (spies.importDraft++, { success: true, articleId: 'a1', versionId: 'v1', status: 'DRAFT' });
  AdminCurrentAffairsService.approveDraft = async () => (spies.approve++, { success: true });
  AdminCurrentAffairsService.compileAndPublish = async () => (spies.publish++, { success: true });
  AdminCurrentAffairsService.compileVersion = async () => (spies.compile++, { success: true });
  const KEY = 'qa-sec1b-ingestion-key-0123456789';
  process.env.CURRENT_AFFAIRS_INGESTION_KEY = KEY;
  const req = (auth) => {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (auth) headers.set('authorization', auth);
    return { url: 'http://localhost/api/admin/current-affairs/import', method: 'POST', headers, json: async () => ({ rawPayload: {}, versionId: 'v1' }) };
  };
  const ctx = { params: Promise.resolve({ id: 'a1' }) };
  const reset = () => Object.keys(spies).forEach((k) => (spies[k] = 0));
  try {
    await test('C-01 valid bearer (no session) → import route reaches the DRAFT creation path only', async () => {
      state.user = null;
      reset();
      const r = await importRoute.POST(req(`Bearer ${KEY}`));
      assert(r.status >= 200 && r.status < 300, `status ${r.status}`);
      assert(spies.importDraft === 1 && spies.approve === 0 && spies.publish === 0 && spies.compile === 0, JSON.stringify(spies));
    });
    await test('C-02 invalid / missing bearer and no session → 401, nothing imported', async () => {
      state.user = null;
      reset();
      const a = await importRoute.POST(req('Bearer wrong-key'));
      const b = await importRoute.POST(req(null));
      assert(a.status === 401 && b.status === 401 && spies.importDraft === 0, `statuses ${a.status}/${b.status}, imports ${spies.importDraft}`);
      const body = await b.clone().text();
      assert(!/qa_sec1b_marker|violates|PGRST/.test(body), 'no raw error text');
    });
    await test('C-03 student session (no bearer) → 403; staff session → 403 (Q1: ingestion admin only); admin session → allowed', async () => {
      reset();
      state.user = USERS.student;
      const s = await importRoute.POST(req(null));
      state.user = USERS.staff;
      const t = await importRoute.POST(req(null));
      assert(s.status === 403 && t.status === 403 && spies.importDraft === 0, `student ${s.status}, staff ${t.status}`);
      state.user = USERS.admin;
      const a = await importRoute.POST(req(null));
      assert(a.status >= 200 && a.status < 300 && spies.importDraft === 1, `admin ${a.status}`);
    });
    await test('C-04 bearer cannot approve or publish (no session → 401, services never called)', async () => {
      state.user = null;
      reset();
      const a = await approveRoute.POST(req(`Bearer ${KEY}`), ctx);
      const p = await publishRoute.POST(req(`Bearer ${KEY}`), ctx);
      assert(a.status === 401 && p.status === 401 && spies.approve === 0 && spies.publish === 0 && spies.compile === 0, `approve ${a.status}, publish ${p.status}, ${JSON.stringify(spies)}`);
    });
  } finally {
    Object.assign(CurrentAffairsImportService, { importDraft: orig.importDraft });
    Object.assign(AdminCurrentAffairsService, { approveDraft: orig.approveDraft, compileAndPublish: orig.compileAndPublish, compileVersion: orig.compileVersion });
    delete process.env.CURRENT_AFFAIRS_INGESTION_KEY;
  }
}

async function part4(entries) {
  // Production configuration: quarantined (feature-gated) actions are unreachable with flags off. Their
  // internal error paths are out of SEC-1B scope (quarantine rule) and listed in the report (Q7).
  setFlags(false);
  const offenders = [];
  let writers = 0;
  for (const e of entries) {
    const r = await invoke(e, USERS.admin, { dbMode: 'fail' });
    const json = (() => {
      try {
        return JSON.stringify(r.res && r.res.__timeout ? {} : r.res) || '';
      } catch {
        return '';
      }
    })();
    let body = json;
    if (e.kind === 'route' && r.res && typeof r.res.clone === 'function') {
      try {
        body = await r.res.clone().text();
      } catch {
        body = '';
      }
    }
    const success = e.kind === 'route' ? r.res && r.res.status >= 200 && r.res.status < 300 && /"success":\s*true/.test(body) : r.res && (r.res.success === true || r.res.ok === true);
    if (r.calls.writes.length) writers++;
    if (r.calls.writes.length && success) offenders.push(`${e.file}#${e.name}: returned success after failed write(s) ${r.calls.writes.join(',')}`);
    if (body.includes('qa_sec1b_marker')) offenders.push(`${e.file}#${e.name}: raw DB error text in result`);
  }
  setFlags(true);
  await test(`F-01 DB failure (production flags): no success after a failed write, no raw DB text (${entries.length} entries, ${writers} attempted writes)`, async () => {
    assert(offenders.length === 0, offenders.slice(0, 40).join('\n'));
  });
  await test('F-02 targeted: Content Studio publish/review/compile surface DB errors (no cache fallback)', async () => {
    const { AdminContentStudioService } = require(path.join(ROOT, 'services/admin-content-studio.service.ts'));
    state.user = USERS.admin;
    state.dbMode = 'fail';
    for (const call of [() => AdminContentStudioService.reviewVersion({ versionId: 'v', decision: 'APPROVED' }), () => AdminContentStudioService.compileVersion('v'), () => AdminContentStudioService.publishVersion('v')]) {
      let threw = null;
      try {
        await call();
      } catch (e) {
        threw = e;
      }
      assert(threw && threw.code === '23505', `expected the DB error to propagate, got ${threw ? threw.message : 'success'}`);
    }
    // ADMIN-IA-1 (Q-L): the Content Studio actions are retired with their screens — no server action reaches these
    // service methods any more (the service keeps failing closed, checked above)
    assert(!fs.existsSync(path.join(ROOT, 'app/(site)/admin/content/actions.ts')), 'the retired Content Studio actions must stay removed');
    state.dbMode = 'ok';
  });
  await test('F-03 targeted: mapUnitToExam no longer fabricates a mapping on failure', async () => {
    const { CurriculumCoverageService } = require(path.join(ROOT, 'services/curriculum-coverage.service.ts'));
    state.dbMode = 'fail';
    let threw = null;
    try {
      await CurriculumCoverageService.mapUnitToExam({ learningUnitId: 'u', examTopicMappingId: 'm' });
    } catch (e) {
      threw = e;
    }
    state.dbMode = 'ok';
    assert(threw, 'mapUnitToExam returned success on DB failure');
  });
}

// ---------- Part 5: live QA identities ----------
async function part5() {
  const { readEnv, dbTarget } = require('./db/_db-env.cjs');
  dbTarget();
  const env = readEnv();
  globalThis.fetch = realFetch;
  const { createClient } = require('@supabase/supabase-js');
  const G = require(path.join(ROOT, 'lib/auth/require-admin.ts'));
  // CI-FIX-1 (#74): CAPTCHA-safe QA session (magic-link token minted server-side); the password argument is unused
  const { qaUserClient } = require('./live/qa-session.cjs');
  const signIn = async (email) => qaUserClient(email).catch((e) => {
    throw new Error(`QA session failed for ${email.split('@')[0]} (${e.code || e.name})`);
  });
  const decide = async (client, permission) => {
    sessionOverride = client;
    try {
      await G.requireAdmin({ permission });
      return 'ok';
    } catch (e) {
      return e.code || `other:${e.message}`;
    } finally {
      sessionOverride = null;
    }
  };
  const admin = await signIn('qa-admin@courage-library.test', env('QA_ADMIN_PASSWORD'));
  const staff = await signIn('qa-staff@courage-library.test', env('QA_STAFF_PASSWORD'));
  const student = await signIn('qa-student@courage-library.test', env('QA_STUDENT_PASSWORD'));
  const anon = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  // RBAC-FIX: the QA accounts hold the Admin / Staff presets (migration 178 backfill); the database decides
  await test('L-01 live: qa-admin (Admin preset) → student data ok, an owner-only key FORBIDDEN', async () => {
    assert((await decide(admin, 'students.view_basic')) === 'ok' && (await decide(admin, 'pro.grant')) === 'FORBIDDEN');
  });
  await test('L-02 live: qa-staff (Staff preset) → FORBIDDEN on student data, allowed on questions', async () => {
    assert((await decide(staff, 'students.view_basic')) === 'FORBIDDEN' && (await decide(staff, 'questions.view')) === 'ok');
  });
  await test('L-03 live: qa-student → FORBIDDEN; anonymous → UNAUTHORIZED', async () => {
    assert((await decide(student, 'team.dashboard')) === 'FORBIDDEN' && (await decide(anon, 'team.dashboard')) === 'UNAUTHORIZED');
  });
  await test('L-04 live: student cannot self-escalate via user_metadata (updateUser role=admin → still FORBIDDEN)', async () => {
    const { error } = await student.auth.updateUser({ data: { role: 'admin' } });
    assert(!error, 'updateUser failed');
    try {
      assert((await decide(student, 'team.dashboard')) === 'FORBIDDEN');
    } finally {
      await student.auth.updateUser({ data: { role: null } });
    }
  });
  await test('L-06 live: qa-staff → FORBIDDEN on a premium action and a taxonomy write; allowed on a QF review read', async () => {
    const premium = require(path.join(ROOT, 'app/(site)/admin/premium/actions.ts'));
    const taxonomy = require(path.join(ROOT, 'app/(site)/admin/taxonomy/actions.ts'));
    const qf = require(path.join(ROOT, 'actions/question-factory.actions.ts'));
    sessionOverride = staff;
    try {
      const p = await premium.searchCandidateAction('qa-nobody@courage-library.test');
      const t = await taxonomy.createTaxonomyNodeAction({ parentId: null, nodeType: 'SUBJECT', name: 'QA should not exist' });
      const q = await qf.qfListReviewQueueAction({});
      assert(p.ok === false && p.error === 'FORBIDDEN', `premium: ${JSON.stringify(p).slice(0, 120)}`);
      assert(t.ok === false && t.error === 'FORBIDDEN', `taxonomy: ${JSON.stringify(t).slice(0, 120)}`);
      assert(!(q && q.ok === false && (q.error === 'FORBIDDEN' || q.error === 'UNAUTHORIZED')) && !(q && q.errorCode === 'UNAUTHORIZED'), `QF review read denied: ${JSON.stringify(q).slice(0, 160)}`);
    } finally {
      sessionOverride = null;
    }
  });
  await test('L-05 live: drill-down action is admin-only with a real staff session', async () => {
    const actions = require(path.join(ROOT, 'app/(site)/admin/live-tests/intelligence/actions.ts'));
    sessionOverride = staff;
    try {
      const r = await actions.getCandidateDrillDownAction('00000000-0000-4000-8000-000000000000');
      assert(r.ok === false && r.error === 'FORBIDDEN', JSON.stringify(r));
    } finally {
      sessionOverride = null;
    }
  });
  // NO sign-out: these clients hold the live job's SHARED QA sessions (CI-LEAN-1 cache). Any auth.signOut() — even
  // { scope: 'local' }, which still revokes the current session on the server — made every later gate (SEC1C, SEC1D,
  // FIXTURE-FINAL) run signed out. The clients are in-memory only (persistSession false); nothing to clean up.
}

(async () => {
  console.log('SEC-1B admin authorization suite');
  await part1();
  const { entries, loadErrors } = loadEntries();
  await part2q(entries);
  await part2(entries, loadErrors);
  await part3();
  await part3b(entries);
  await part4(entries);
  if (ARGS.has('--live')) { restoreRunnerMfaEnv(); /* R-M MFA-PIN: the live part runs under the runner's real MFA mode */ await part5(); }
  fs.writeFileSync(path.join(require('os').tmpdir(), 'sec1b_matrix.json'), JSON.stringify(matrix, null, 1));
  console.log(lines.join('\n'));
  console.log('\nmatrix:', JSON.stringify(matrix.counts));
  console.log(`\nSEC-1B suite: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(lines.join('\n'));
  console.log('SUITE ERROR', String(e && e.stack ? e.stack : e).slice(0, 800));
  process.exit(1);
});
