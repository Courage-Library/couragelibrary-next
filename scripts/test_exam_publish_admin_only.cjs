#!/usr/bin/env node
/**
 * EXAM-PUBLISH-ADMIN-ONLY (owner decision, 15 Dec 2026) — only an ADMIN makes an exam live (exams.is_active = true).
 * Offline: mocks only (no network, no database). The server decides; hiding a button is never enough.
 *
 * RBAC-FIX R-A (owner GO 20 Dec 2026): access comes from the team tables (fn_my_access), each guard names its permission.
 * Publish, archive and delete are OWNER-ONLY keys (exams.publish / exams.archive / exams.delete: no preset holds them, the
 * Admin preset included); the course launch is courses.launch (the Admin preset holds it, the Staff preset does not).
 *   R  behaviour (the real actions + the real guard): publish, archive, delete and the course launch refuse anonymous,
 *      student, user_metadata "admin", app_metadata "admin" without a team row and STAFF (and, for the owner-only three,
 *      the ADMIN preset) with the standard refusal, before any database or service call; the Owner's publish really writes
 *      is_active = true
 *   G  each of those actions starts with guardAdminAction({ permission: <its key> }); the key is owner-only / not Staff's
 *   W  one live writer: only ExamOnboardingService.publishExam sets exams.is_active to true, only publishExamAction calls
 *      it; every app insert into exams sets is_active: false (the column default is true); no raw SQL / function does it
 *   L  SEC1B keeps publishExamAction in its admin-only list
 *   N  negative controls: each rule must fail on a source that breaks it
 *
 * Run: node scripts/test_exam_publish_admin_only.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const EXAM_ACTIONS = 'app/(site)/admin/exams/actions.ts';
const LESSON_ACTIONS = 'app/(site)/admin/lessons/actions.ts';
const SERVICE = 'services/exam-onboarding/exam-onboarding.service.ts';
const SEC1B = 'scripts/test_sec1b_admin_authz.cjs';
/** every path that changes what is live: the action, and the service call it may reach only as an admin */
const LIVE_ACTIONS = [
  { file: EXAM_ACTIONS, name: 'publishExamAction', args: ['exam-1', null], key: 'exams.publish', ownerOnly: true },
  { file: EXAM_ACTIONS, name: 'archiveExamAction', args: ['exam-1'], key: 'exams.archive', ownerOnly: true },
  { file: EXAM_ACTIONS, name: 'deleteExamDraftAction', args: ['exam-1', 'qa-exam'], key: 'exams.delete', ownerOnly: true },
  { file: LESSON_ACTIONS, name: 'setCourseLaunchAction', args: ['exam-1', 'LIVE'], key: 'courses.launch', ownerOnly: false },
];

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1500)}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}

// ---------- TS transpile, @/ alias, mocks ----------
const compile = (module, filename, source) =>
  module._compile(
    ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    filename,
  );
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request.startsWith('@/') ? path.resolve(ROOT, request.slice(2)) : request, ...rest);
};
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => compile(module, filename, fs.readFileSync(filename, 'utf8'));

const state = { user: null, sessionError: false, calls: [] };
function makeDb() {
  const builder = (table) => {
    const chain = {};
    for (const op of ['select', 'eq', 'neq', 'in', 'or', 'not', 'is', 'order', 'limit', 'range', 'insert', 'update', 'upsert', 'delete'])
      chain[op] = (arg) => {
        if (['insert', 'update', 'upsert', 'delete'].includes(op)) state.calls.push({ table, op, arg });
        return chain;
      };
    const done = () => Promise.resolve({ data: null, error: null, count: 0 });
    chain.single = done;
    chain.maybeSingle = done;
    chain.then = (f, r) => done().then(f, r);
    return chain;
  };
  return {
    from: (table) => (state.calls.push({ table, op: 'from' }), builder(table)),
    // RBAC-FIX R-A: the session's own access read (the guard) answers from the team fixture and is not a data call
    rpc: async (name) =>
      name === 'fn_my_access'
        ? { data: state.user ? myAccess(ROOT, state.user, TEAM, { mfa: { required: false, aal: 'aal1' } }) : null, error: null }
        : (state.calls.push({ op: 'rpc', name }), { data: null, error: null }),
    auth: {
      getUser: async () => {
        if (state.sessionError) throw new Error('session unavailable');
        return { data: { user: state.user }, error: null };
      },
    },
  };
}
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => makeDb(),
    createAdminServerSupabaseClient: () => makeDb(),
    createPublicServerSupabaseClient: () => makeDb(),
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return Object.prototype.hasOwnProperty.call(MOCKS, request) ? MOCKS[request] : load.call(this, request, ...rest);
};
globalThis.fetch = async () => {
  throw new Error('network disabled in this gate');
};
globalThis.WebSocket ??= class {};
delete process.env.ADMIN_MFA_REQUIRED;

/** the actions module, from the repo or from a changed source (negative controls) */
function loadActions(rel, source) {
  const filename = path.join(ROOT, rel);
  if (source === undefined) return require(filename);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  compile(m, filename, source);
  return m.exports;
}

const { myAccess, readPresets } = require('./lib/rbac-access-fixture.cjs');
const PRESETS = readPresets(ROOT);
/** the team tables: the Owner, an Admin-preset member, a Staff-preset member (nobody else holds a role) */
const TEAM = { 'u-owner': 'owner', 'u-admin': 'admin', 'u-staff': 'staff' };
const USERS = {
  anonymous: [null, 'UNAUTHORIZED'],
  student: [{ id: 'u-student', email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} }, 'FORBIDDEN'],
  'user_metadata admin': [{ id: 'u-student', email: 'student@courage-library.test', app_metadata: {}, user_metadata: { role: 'admin' } }, 'FORBIDDEN'],
  'app_metadata admin, no team row': [{ id: 'u-meta', email: 'meta@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} }, 'FORBIDDEN'],
  staff: [{ id: 'u-staff', email: 'staff@courage-library.test', app_metadata: { role: 'staff' }, user_metadata: {} }, 'FORBIDDEN'],
};
/** refused only on the owner-only actions */
const ADMIN_PRESET = { id: 'u-admin', email: 'admin@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} };
const OWNER = { id: 'u-owner', email: 'owner@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} };
const ADMIN = OWNER; // the one who may do all four

/** what the actions may reach: stubbed so an ALLOWED call is recorded and succeeds */
function stubServices() {
  const { ExamReadinessService } = require(path.join(ROOT, 'services/exam-onboarding/exam-readiness.service.ts'));
  const { ExamOnboardingService } = require(path.join(ROOT, SERVICE));
  const { CoverageService } = require(path.join(ROOT, 'services/learning/coverage.service.ts'));
  ExamReadinessService.evaluateReadiness = async () => (state.calls.push({ op: 'readiness' }), { isPublishable: true, blockingIssuesCount: 0, blockingIssues: [], examSlug: 'qa-exam', examTitle: 'QA exam' });
  ExamOnboardingService.deleteExam = async () => (state.calls.push({ op: 'deleteExam' }), { deletedExam: { title: 'QA exam', slug: 'qa-exam' } });
  CoverageService.setLaunch = async (_id, status) => (state.calls.push({ op: 'setLaunch' }), { success: true, data: { status } });
}
async function call(mod, action, user, sessionError = false) {
  Object.assign(state, { user, sessionError, calls: [] });
  const res = await mod[action.name](...action.args);
  return { res, calls: state.calls };
}
const liveWrites = (calls) => calls.filter((c) => c.table === 'exams' && c.op === 'update' && c.arg && c.arg.is_active === true);

/** R: every problem found when the non-admin users call these actions (empty = all refused, nothing touched) */
async function refusals(mod, actions) {
  const bad = [];
  for (const a of actions)
    for (const [who, [user, code]] of Object.entries(a.ownerOnly ? { ...USERS, 'admin preset': [ADMIN_PRESET, 'FORBIDDEN'] } : USERS)) {
      const { res, calls } = await call(mod, a, user);
      if (!(res && res.ok === false && res.success === false && res.error === code)) bad.push(`${a.name}: ${who} is not refused with ${code}`);
      if (calls.length) bad.push(`${a.name}: ${who} reached ${calls.map((c) => c.op).join(', ')} before the refusal`);
    }
  return bad;
}

// ---------- static rules (pure: sources in, problems out) ----------
const parse = (file, src) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const visit = (n, f) => (f(n), n.forEachChild((c) => visit(c, f)));
const strip = (n) => {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  return n;
};
const enclosing = (n) => {
  while (n && !((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.body)) n = n.parent;
  return n;
};

/** G: the action's first statement is `const x = await guardAdminAction({ permission: "<its key>" })`, the second returns a
 *  refusal; the key is owner-only (publish / archive / delete) or at least not the Staff preset's (the course launch) */
function guardRule(file, src, name) {
  const a = LIVE_ACTIONS.find((x) => x.name === name);
  let fn = null;
  visit(parse(file, src), (n) => ts.isFunctionDeclaration(n) && n.name && n.name.text === name && (fn = n));
  if (!fn) return [`${name} not found in ${file}`];
  const [first, second] = fn.body.statements;
  const decl = first && ts.isVariableStatement(first) ? first.declarationList.declarations[0] : null;
  const awaited = decl && decl.initializer && ts.isAwaitExpression(decl.initializer) ? strip(decl.initializer.expression) : null;
  if (!awaited || !ts.isCallExpression(awaited) || awaited.expression.getText() !== 'guardAdminAction') return [`${name}: guardAdminAction() is not the first statement`];
  const opt = awaited.arguments.length === 1 ? awaited.arguments[0].getText() : '';
  const key = (opt.match(/^\{ permission: "([a-z_.]+)" \}$/) || [])[1];
  if (!key || key !== a.key) return [`${name}: the guard is ${opt || '(no options)'} — it must be { permission: "${a.key}" }`];
  if (a.ownerOnly && !PRESETS.ownerOnly.includes(key)) return [`${name}: ${key} is not owner-only`];
  if (!PRESETS.all.includes(key) || PRESETS.presets.staff.permissions.includes(key)) return [`${name}: ${key} is held by the Staff preset (or unknown)`];
  const v = decl.name.getText();
  return second && second.getText() === `if (!${v}.ok) return ${v};` ? [] : [`${name}: the refusal is not returned right after the guard`];
}

/** the table of the `.from(x)` this call hangs on: 'exams', another literal, '?' (not a literal), or null (no .from) */
function tableOf(node) {
  let n = node.expression.expression;
  while (n) {
    n = strip(n);
    if (ts.isCallExpression(n)) {
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'from') {
        const receiver = n.expression.expression.getText();
        if (/storage$/.test(receiver) || /^(Array|Buffer)$/.test(receiver)) return null;
        const a = n.arguments[0];
        return a && ts.isStringLiteralLike(a) ? a.text : '?';
      }
      n = n.expression;
    } else if (ts.isPropertyAccessExpression(n)) n = n.expression;
    else return null;
  }
  return null;
}

/** what an object literal does to is_active: 'true' | 'false' | 'absent' | 'unclear' */
function activeOf(obj) {
  let v = 'absent';
  for (const p of obj.properties) {
    if (ts.isSpreadAssignment(p)) {
      const s = strip(p.expression);
      const parts = ts.isConditionalExpression(s) ? [strip(s.whenTrue), strip(s.whenFalse)] : [s];
      if (!parts.every((x) => ts.isObjectLiteralExpression(x) && activeOf(x) === 'absent')) return 'unclear';
    } else if (p.name && ts.isComputedPropertyName(p.name)) return 'unclear';
    else if (p.name && p.name.text === 'is_active') {
      const t = ts.isPropertyAssignment(p) ? strip(p.initializer).getText() : '';
      v = t === 'true' || t === 'false' ? t : 'unclear';
    }
  }
  return v;
}

/** W: every app write to exams, and who calls publishExam */
function writerRules(sources) {
  const bad = [];
  const live = [];
  const publishCalls = [];
  let inserts = 0;
  for (const [file, src] of Object.entries(sources)) {
    if (/\b(update\s+(only\s+)?(public\.)?exams\s+set|insert\s+into\s+(public\.)?exams\b)/i.test(src)) bad.push(`W-1 ${file}: raw SQL writes exams`);
    if (!/\bexams\b|publishExam\b|\.from\(/.test(src)) continue;
    visit(parse(file, src), (n) => {
      if ((ts.isPropertyAccessExpression(n) && n.name.text === 'publishExam') || (ts.isStringLiteralLike(n) && n.text === 'publishExam')) {
        const f = enclosing(n);
        publishCalls.push(`${file}#${f && f.name ? f.name.getText() : '?'}`);
      }
      if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
      const op = n.expression.name.text;
      if (!['insert', 'update', 'upsert'].includes(op)) return;
      const table = tableOf(n);
      const f = enclosing(n);
      const at = `${file}#${f && f.name ? f.name.getText() : '?'}`;
      if (table === '?') return void bad.push(`W-1 ${at}: ${op} on a table that is not a literal (it could be exams)`);
      if (table !== 'exams') return;
      const arg = n.arguments[0] ? strip(n.arguments[0]) : null;
      if (op === 'upsert') return void bad.push(`W-1 ${at}: upsert on exams`);
      if (op === 'insert') {
        inserts++;
        if (!arg || !ts.isObjectLiteralExpression(arg) || activeOf(arg) !== 'false') bad.push(`W-2 ${at}: an insert into exams must set is_active: false (the column default is true)`);
        return;
      }
      if (arg && ts.isObjectLiteralExpression(arg)) {
        const v = activeOf(arg);
        if (v === 'true') live.push(at);
        if (v === 'unclear') bad.push(`W-1 ${at}: cannot tell whether this update makes an exam live`);
        return;
      }
      // a payload variable: it starts as a literal, and nothing in that function can put is_active into it
      let start = null;
      if (f && arg && ts.isIdentifier(arg)) visit(f, (d) => ts.isVariableDeclaration(d) && d.name.getText() === arg.text && d.initializer && (start = strip(d.initializer)));
      const name = arg ? arg.getText() : '';
      let unsafe = !start || !ts.isObjectLiteralExpression(start) || activeOf(start) !== 'absent';
      if (f) {
        visit(f, (x) => {
          if (/^is_active$/.test(x.text || '') && (ts.isIdentifier(x) || ts.isStringLiteralLike(x))) unsafe = true;
          if (ts.isElementAccessExpression(x) && x.expression.getText() === name) unsafe = true;
          if (ts.isCallExpression(x) && x.expression.getText() === 'Object.assign') unsafe = true;
          if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken && x.left.getText() === name) unsafe = true;
        });
      }
      if (unsafe) bad.push(`W-1 ${at}: the update payload could change is_active`);
    });
  }
  if (live.join() !== `${SERVICE}#publishExam`) bad.push(`W-1 exactly one live writer expected (${SERVICE}#publishExam), found: ${live.join(', ') || 'none'}`);
  if (publishCalls.join() !== `${EXAM_ACTIONS}#publishExamAction`) bad.push(`W-3 publishExam may be called only by publishExamAction, found: ${publishCalls.join(', ') || 'none'}`);
  if (!inserts) bad.push('W-2 no insert into exams found (the scan is broken)');
  if (/^\s*["']use server["']/m.test(sources[SERVICE] || '')) bad.push(`W-3 ${SERVICE} is callable from the browser ("use server")`);
  return bad;
}
/** W-4: no migration function or statement switches an exam live */
const sqlRule = (files) =>
  Object.entries(files)
    .filter(([, sql]) => /update\s+(only\s+)?(public\.)?exams\b[^;]*\bset\b[^;]*\bis_active\s*=/i.test(sql.replace(/--[^\n]*/g, '')))
    .map(([f]) => `W-4 ${f}: SQL sets exams.is_active`);

/** L: the SEC1B admin-only list names the action */
function sec1bRule(src) {
  const from = src.indexOf('const ADMIN_ONLY = new Set([');
  const block = from < 0 ? '' : src.slice(from, src.indexOf('\n]);', from)).replace(/\/\/[^\n]*/g, '');
  const names = (/\[([^\]]*)\]\.map\(\(n\) => `app\/\(site\)\/admin\/exams\/actions\.ts#\$\{n\}`\)/.exec(block) || [])[1] || '';
  return ['publishExamAction', 'archiveExamAction', 'deleteExamDraftAction'].filter((n) => !names.includes(`'${n}'`)).map((n) => `L-1 SEC1B's admin-only list does not include ${n}`);
}

function walk(rel, re, out = {}) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(r, re, out);
    else if (re.test(e.name)) out[r] = read(r);
  }
  return out;
}

(async () => {
  console.log('EXAM-PUBLISH-ADMIN-ONLY');
  stubServices();
  const exams = read(EXAM_ACTIONS);
  const service = read(SERVICE);
  const sec1b = read(SEC1B);
  const app = {};
  for (const d of ['app', 'actions', 'lib', 'services', 'components', 'hooks', 'utils', 'types']) walk(d, /\.(ts|tsx)$/, app);
  for (const f of fs.readdirSync(ROOT).filter((x) => /\.ts$/.test(x))) app[f] = read(f);
  const migrations = walk('supabase/migrations', /\.sql$/);

  // R
  for (const a of LIVE_ACTIONS)
    await test(`R-1 ${a.name}: anonymous, student, user_metadata admin and staff refused before any database / service call`, async () => {
      const bad = await refusals(loadActions(a.file), [a]);
      assert(!bad.length, bad.join('\n        '));
    });
  await test('R-2 staff publish: the standard refusal message, no exam made live', async () => {
    const { res, calls } = await call(loadActions(EXAM_ACTIONS), LIVE_ACTIONS[0], USERS.staff[0]);
    assert(res.error === 'FORBIDDEN' && res.message === 'You do not have permission to perform this action.' && !liveWrites(calls).length, JSON.stringify(res));
  });
  await test('R-3 a session that cannot be read is a refusal (fails closed)', async () => {
    const { res, calls } = await call(loadActions(EXAM_ACTIONS), LIVE_ACTIONS[0], ADMIN, true);
    assert(res.ok === false && res.error === 'UNAUTHORIZED' && !calls.length, JSON.stringify(res));
  });
  await test('R-4 the Owner: publish succeeds and writes is_active = true once, after the readiness check', async () => {
    const { res, calls } = await call(loadActions(EXAM_ACTIONS), LIVE_ACTIONS[0], ADMIN);
    assert(res.success === true && liveWrites(calls).length === 1, JSON.stringify({ res, calls }).slice(0, 400));
    assert(calls.findIndex((c) => c.op === 'readiness') >= 0 && calls.findIndex((c) => c.op === 'readiness') < calls.findIndex((c) => c.op === 'update'), 'readiness is not checked first');
  });
  await test('R-5 the Owner: archive, delete and course launch are allowed; the Admin preset: the course launch only', async () => {
    for (const a of LIVE_ACTIONS.slice(1)) {
      const { res, calls } = await call(loadActions(a.file), a, ADMIN);
      assert(res.success === true && calls.length > 0, `${a.name}: ${JSON.stringify(res).slice(0, 200)}`);
    }
    const launch = await call(loadActions(LESSON_ACTIONS), LIVE_ACTIONS[3], ADMIN_PRESET);
    assert(launch.res.success === true && launch.calls.length > 0, `admin preset launch: ${JSON.stringify(launch.res).slice(0, 200)}`);
    for (const a of LIVE_ACTIONS.slice(0, 3)) {
      const { res, calls } = await call(loadActions(a.file), a, ADMIN_PRESET);
      assert(res.error === 'FORBIDDEN' && !calls.length, `admin preset ${a.name}: ${JSON.stringify(res).slice(0, 200)}`);
    }
  });

  // G / W / L
  await test('G-1 each live-status action starts with guardAdminAction({ permission: <its key> }); owner-only / not Staff\'s', () => {
    const bad = LIVE_ACTIONS.flatMap((a) => guardRule(a.file, read(a.file), a.name));
    assert(!bad.length, bad.join('\n        '));
  });
  await test('W-1..W-3 one live writer, one caller, every insert into exams is not live', () => {
    assert(Object.keys(app).length > 500, `only ${Object.keys(app).length} app files read`);
    const bad = writerRules(app);
    assert(!bad.length, bad.join('\n        '));
    return `${Object.keys(app).length} files`;
  });
  await test('W-4 no migration SQL sets exams.is_active', () => {
    assert(Object.keys(migrations).length > 150, 'migrations not read');
    const bad = sqlRule(migrations);
    assert(!bad.length, bad.join('\n        '));
    return `${Object.keys(migrations).length} migrations`;
  });
  await test('L-1 SEC1B keeps publish, archive and delete in its admin-only list', () => {
    const bad = sec1bRule(sec1b);
    assert(!bad.length, bad.join('\n        '));
  });

  // N: negative controls — a broken source must be caught
  const swap = (src, a, b) => {
    const out = src.replace(a, () => b);
    assert(out !== src, `the control did not change the source: ${String(a).slice(0, 80)}`);
    return out;
  };
  const inAction = (name, a, b) => {
    const i = exams.indexOf(`export async function ${name}(`);
    return exams.slice(0, i) + swap(exams.slice(i), a, b);
  };
  const caught = (problems, re) => assert(problems.some((p) => re.test(p)), `not caught; got: ${problems.join(' | ') || 'nothing'}`);
  const withFile = (file, src) => ({ ...app, [file]: src });

  await test('N-1 publish guarded by a Staff key → caught by the behaviour (staff reaches the live write) and by G-1', async () => {
    const src = inAction('publishExamAction', 'guardAdminAction({ permission: "exams.publish" })', 'guardAdminAction({ permission: "questions.view" })');
    const mod = loadActions(EXAM_ACTIONS, src);
    caught(await refusals(mod, [LIVE_ACTIONS[0]]), /staff is not refused/);
    assert(liveWrites((await call(mod, LIVE_ACTIONS[0], USERS.staff[0])).calls).length === 1, 'the harness does not see the staff live write');
    caught(guardRule(EXAM_ACTIONS, src, 'publishExamAction'), /it must be/);
  });
  await test('N-1b publish guarded by an Admin-preset key → caught (the Admin preset reaches the live write) and by G-1', async () => {
    const src = inAction('publishExamAction', 'guardAdminAction({ permission: "exams.publish" })', 'guardAdminAction({ permission: "exams.edit" })');
    caught(await refusals(loadActions(EXAM_ACTIONS, src), [LIVE_ACTIONS[0]]), /admin preset is not refused/);
    caught(guardRule(EXAM_ACTIONS, src, 'publishExamAction'), /it must be/);
  });
  await test('N-2 the guard removed from publish → caught by the behaviour (anonymous gets through) and by G-1', async () => {
    const src = inAction('publishExamAction', /const auth = await guardAdminAction\(\{ permission: "exams\.publish" \}\)[^\n]*\n\s*if \(!auth\.ok\) return auth;\n/, '');
    caught(await refusals(loadActions(EXAM_ACTIONS, src), [LIVE_ACTIONS[0]]), /anonymous is not refused/);
    caught(guardRule(EXAM_ACTIONS, src, 'publishExamAction'), /not the first statement/);
  });
  await test('N-3 the refusal not returned → caught by G-1', () => {
    caught(guardRule(EXAM_ACTIONS, inAction('publishExamAction', '  if (!auth.ok) return auth;\n', ''), 'publishExamAction'), /refusal is not returned/);
  });
  await test('N-4 archive / delete opened to staff → caught', async () => {
    for (const a of LIVE_ACTIONS.slice(1, 3)) {
      const src = inAction(a.name, `guardAdminAction({ permission: "${a.key}" })`, 'guardAdminAction({ permission: "questions.view" })');
      caught(await refusals(loadActions(EXAM_ACTIONS, src), [a]), /staff is not refused/);
      caught(guardRule(EXAM_ACTIONS, src, a.name), /it must be/);
    }
  });
  await test('N-5 a second live writer (literal, variable, payload, upsert, unknown table, raw SQL) → caught', () => {
    const f = 'lib/qa-second-writer.ts';
    const w = (body) => writerRules(withFile(f, `export async function go(db: any, on: boolean, p: any, t: string) { ${body} }`));
    caught(w('await db.from("exams").update({ is_active: true }).eq("id", "x");'), /exactly one live writer/);
    caught(w('await db.from("exams").update({ is_active: on }).eq("id", "x");'), /cannot tell/);
    caught(w('await db.from("exams").update({ ...p }).eq("id", "x");'), /cannot tell/);
    caught(w('await db.from("exams").update(p).eq("id", "x");'), /payload could change/);
    caught(w('const q: any = {}; q.is_active = on; await db.from("exams").update(q).eq("id", "x");'), /payload could change/);
    caught(w('await db.from("exams").upsert({ id: "x", is_active: false });'), /upsert on exams/);
    caught(w('await db.from(t).update({ is_active: true }).eq("id", "x");'), /not a literal/);
    caught(w('await db.query("UPDATE public.exams SET is_active = true");'), /raw SQL/);
  });
  await test('N-6 the identity edit lets is_active through → caught', () => {
    caught(writerRules(withFile(SERVICE, swap(service, "if (params.title) updatePayload.title = params.title.trim();", "if (params.title) updatePayload.title = params.title.trim();\n    updatePayload.is_active = true;"))), /updateExamIdentity: the update payload could change/);
  });
  await test('N-7 an insert into exams without is_active: false → caught (the column default is true)', () => {
    caught(writerRules(withFile(SERVICE, swap(service, /\n\s*is_active: false,\n(\s*\}\)\s*\n\s*\.select\('id, title, slug'\))/, '\n$1'))), /createExamDraft: an insert into exams must set/);
    caught(writerRules(withFile('lib/qa-insert.ts', 'export async function go(db: any) { await db.from("exams").insert({ title: "x", is_active: true }); }')), /must set is_active: false/);
  });
  await test('N-8 another caller of publishExam → caught', () => {
    caught(writerRules(withFile('app/api/qa/route.ts', 'export async function POST() { return ExamOnboardingService.publishExam("x"); }')), /W-3 publishExam may be called only/);
    caught(writerRules(withFile('app/api/qa/route.ts', 'export async function POST() { return ExamOnboardingService["publishExam"]("x"); }')), /W-3 publishExam may be called only/);
  });
  await test('N-9 a database function that sets an exam live → caught', () => {
    caught(sqlRule({ 'x.sql': 'CREATE FUNCTION public.f() RETURNS void LANGUAGE sql AS $$ UPDATE public.exams\n SET is_active = true WHERE id = $1; $$;' }), /W-4/);
  });
  await test('N-10 publishExamAction dropped from the SEC1B list (or only commented) → caught', () => {
    caught(sec1bRule(swap(sec1b, "['publishExamAction', 'archiveExamAction'", "['archiveExamAction'")), /does not include publishExamAction/);
  });

  console.log(`\nEXAM-PUBLISH-ADMIN-ONLY: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log('SUITE ERROR', String((e && e.stack) || e).slice(0, 800));
  process.exit(1);
});
