#!/usr/bin/env node
/**
 * SYLLABUS-V3-CLOSE (owner 2026-12-03; docs/syllabus/SYLLABUS_MAP_1_DESIGN.md Risk 6) — offline gate.
 * No NEW SYLLABUS_INTAKE (v2 / v3) intake: the server refuses creation (the action AND the service), the screen shows a
 * short notice + a link to Master & exam maps. Intakes already created still open, review, import and discard.
 * The real modules are transpiled and run with stubs (no network, no database).
 *   V-1 createIntakeAction → CLOSED; the service is never called
 *   V-2 SyllabusIntakeService.create → CLOSED before any database read or write (and before parsing the paste)
 *   V-3 every other intake action still reaches its service method (decide / bulk / undo / import / discard)
 *   V-4 the service's existing-session paths still reach the database (get → items, importDraft → fn_syllabus_intake_import)
 *   V-5 the screen: the notice + the link to /admin/syllabus/map + the existing intakes; no paste box, no "Create intake"
 *   V-6 no migration redefines a v3 intake function (the DB functions are unchanged: 116 + 119 only)
 *   N-1…N-3 negative controls: without the action guard V-1 fails; without the service guard V-2 fails; with the switch
 *       off both fail
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const ACTIONS = 'app/(site)/admin/syllabus/intake/actions.ts';
const SERVICE = 'services/syllabus/intake.service.ts';
const TYPES = 'lib/syllabus/intake-types.ts';
const WIZARD = 'components/admin/syllabus/intake-wizard.tsx';

/** a recorder for every database touch: any property read on the client counts */
function dbRecorder() {
  const calls = [];
  const chain = new Proxy(function () {}, {
    get: (_t, k) => (k === 'then' ? undefined : (calls.push(String(k)), chain)),
    apply: () => chain,
  });
  const client = {
    from: (t) => (calls.push(`from:${t}`), chain),
    rpc: (fn) => (calls.push(`rpc:${fn}`), Promise.resolve({ data: null, error: { message: 'stub' } })),
  };
  return { calls, client };
}

function loader(stubs, overrides) {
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
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const adminStub = { guardAdminAction: async () => ({ ok: true, userId: '00000000-0000-4000-8000-000000000001', userEmail: 'admin@example.test' }), sanitizeActionResult: (_n, r) => r };
const UUID = '00000000-0000-4000-8000-0000000000aa';
const VALID_INPUT = { examId: UUID, cycleId: null, tier: null, referenceUrl: null, json: '{"contract_version":3}' };

/** V-1 on a given source set: returns { r, serviceCalls } */
async function runAction(overrides = {}) {
  const serviceCalls = [];
  const svc = new Proxy({}, { get: (_t, k) => async (...args) => (serviceCalls.push(String(k)), { success: true, data: { sessionId: UUID, stats: {}, summary: {}, nodeId: null, batchId: UUID, count: 1, created: 0, deleted: 0, versionId: UUID, id: UUID }, args }) });
  const load = loader({ 'next/cache': { revalidatePath: () => {} }, '@/lib/auth/require-admin': adminStub, '@/services/syllabus/intake.service': { SyllabusIntakeService: svc } }, overrides);
  const a = load(ACTIONS);
  const r = await a.createIntakeAction(VALID_INPUT);
  return { a, r, serviceCalls };
}

/** V-2 on a given source set: returns { r, calls } */
async function runServiceCreate(overrides = {}) {
  const db = dbRecorder();
  const load = loader({ '@/lib/auth/require-admin': adminStub, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db.client } }, overrides);
  const { SyllabusIntakeService } = load(SERVICE);
  let r;
  try {
    r = await SyllabusIntakeService.create(VALID_INPUT);
  } catch (e) {
    r = { success: false, code: 'THREW', error: String(e && e.message) };
  }
  return { r, calls: db.calls, SyllabusIntakeService, db };
}

const v1ok = ({ r, serviceCalls }) => r && r.success === false && r.code === 'CLOSED' && /^Syllabus import is being rebuilt — exam by exam, one subject at a time\./.test(r.error) && !/Master & exam maps|MASTER_INTAKE|EXAM_MAP|exam map/i.test(r.error) && serviceCalls.length === 0;
const v2ok = ({ r, calls }) => r && r.success === false && r.code === 'CLOSED' && calls.length === 0;

(async () => {
  // ------------------------------------------------------------------ V-1 / V-2
  const act = await runAction();
  check('V-1 createIntakeAction refuses on the server (CLOSED, "Syllabus import is being rebuilt …", no file types); the service is never called', v1ok(act), JSON.stringify({ code: act.r.code, serviceCalls: act.serviceCalls }));
  const svc = await runServiceCreate();
  check('V-2 SyllabusIntakeService.create refuses (CLOSED) before any database read or write', v2ok(svc), JSON.stringify({ code: svc.r.code, calls: svc.calls }));

  // ------------------------------------------------------------------ V-3 the other actions still reach the service
  {
    const a = act.a;
    const before = act.serviceCalls.length;
    await a.decideIntakeItemAction(UUID, UUID, 'LINK', UUID);
    await a.bulkIntakeAction(UUID, 'LINK_EXACT', [UUID]);
    await a.undoIntakeBulkAction(UUID);
    await a.importIntakeAction(UUID, null, 'VERIFIED');
    await a.discardIntakeAction(UUID);
    await a.addIntakeCycleAction(UUID);
    const got = act.serviceCalls.slice(before);
    check('V-3 existing intakes: decide / bulk / undo / import / discard (and add cycle) still reach their service methods', JSON.stringify(got) === JSON.stringify(['decide', 'bulk', 'undoBulk', 'importDraft', 'discard', 'addCurrentCycle']), JSON.stringify(got));
  }

  // ------------------------------------------------------------------ V-4 the service's existing-session paths still reach the DB
  {
    const { SyllabusIntakeService, db } = svc;
    db.calls.length = 0;
    await SyllabusIntakeService.get(UUID).catch(() => null);
    const getCalls = db.calls.slice();
    db.calls.length = 0;
    await SyllabusIntakeService.importDraft(UUID, null, 'VERIFIED').catch(() => null);
    const importCalls = db.calls.slice();
    check('V-4 existing sessions: get reads syllabus_intake_items; importDraft calls fn_syllabus_intake_import', getCalls.includes('from:syllabus_intake_items') && importCalls.includes('rpc:fn_syllabus_intake_import'), JSON.stringify({ getCalls: getCalls.filter((c) => /:/.test(c)), importCalls: importCalls.filter((c) => /:/.test(c)) }));
  }

  // ------------------------------------------------------------------ V-5 the screen
  {
    const load = loader(
      {
        'next/navigation': { useRouter: () => ({ push: () => {}, refresh: () => {} }) },
        'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
        '@/app/(site)/admin/syllabus/intake/actions': { createIntakeAction: async () => ({ success: false }), addIntakeCycleAction: async () => ({ success: false }) },
      },
      {}
    );
    const { IntakeWizard } = load(WIZARD);
    const session = { id: UUID, examTitle: 'QA Exam', cycleYear: 2026, tier: null, basedOn: 'notice 2026', asOf: null, status: 'IN_REVIEW' };
    const html = renderToStaticMarkup(React.createElement(IntakeWizard, { exams: [{ id: UUID, title: 'QA Exam', slug: 'qa-exam' }], cycles: [], sessions: [session], template: null, preferredNames: [], loadError: null }));
    const text = html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
    const ok =
      /data-intake-closed=""/.test(html) &&
      /Syllabus import is being rebuilt — exam by exam, one subject at a time/.test(text) &&
      !/href="\/admin\/syllabus\/map"/.test(html) &&
      !/Master & exam maps|MASTER_INTAKE|EXAM_MAP/.test(text) &&
      html.includes(`href="/admin/syllabus/intake/${UUID}"`) &&
      !/Create intake/.test(text) &&
      !/id="in-json"/.test(html) &&
      !/id="in-prompt"/.test(html);
    check('V-5 the screen: the "being rebuilt" notice, NO link to /admin/syllabus/map or file types, the existing intake; no paste box, no prompt, no "Create intake"', ok, ok ? '' : text.slice(0, 300));
  }

  // ------------------------------------------------------------------ V-6 the v3 database functions are untouched
  {
    const migs = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'));
    const defs = migs.filter((f) => /FUNCTION public\.fn_syllabus_intake_create\(/.test(read(`supabase/migrations/${f}`)));
    check('V-6 fn_syllabus_intake_create is defined only by 116 and 119 (no migration in this change)', JSON.stringify(defs) === JSON.stringify(['20261027000116_ca2_syllabus_intake.sql', '20261028000119_ca4_templates_node_lessons_hindi.sql']), JSON.stringify(defs));
  }

  // ------------------------------------------------------------------ V-7 EXAM-INTAKE-1 Step 0 (owner 2026-12-04): the map tab is hidden
  {
    const nav = read('lib/admin/nav.ts');
    const tabRe = /href: "\/admin\/syllabus\/map"|Master & exam maps/;
    const stillGuarded = /"\/admin\/syllabus\/map",/.test(nav) && /"\/admin\/syllabus\/map\/\[id\]",/.test(nav) && fs.existsSync(path.join(ROOT, 'app/(site)/admin/syllabus/map/page.tsx'));
    check('V-7 no "Master & exam maps" tab / link in the admin nav; the route stays (admin-only route list + page file)', !tabRe.test(nav) && stillGuarded, JSON.stringify({ tab: tabRe.test(nav), stillGuarded }));
    check('V-7 negative control: the old tab line is caught', tabRe.test(`${nav}\n{ label: "Master & exam maps", href: "/admin/syllabus/map", access: "admin" },`));
  }

  // ------------------------------------------------------------------ negative controls
  {
    const actSrc = read(ACTIONS);
    const actGuard = /\n\s*\/\/ SYLLABUS-V3-CLOSE[^\n]*\n\s*if \(INTAKE_NEW_CLOSED\) return \{[^\n]*\n/;
    check('N-1 setup: the action guard is found exactly once', (actSrc.match(new RegExp(actGuard.source, 'g')) || []).length === 1);
    const n1 = await runAction({ [ACTIONS]: actSrc.replace(actGuard, '\n') });
    check('N-1 negative control: without the action guard, V-1 FAILS (the service is called)', !v1ok(n1), JSON.stringify({ code: n1.r.code, serviceCalls: n1.serviceCalls }));

    const svcSrc = read(SERVICE);
    const svcGuard = /\n\s*\/\/ SYLLABUS-V3-CLOSE[^\n]*\n\s*if \(INTAKE_NEW_CLOSED\) return fail\("CLOSED", INTAKE_CLOSED_MESSAGE\);\n/;
    check('N-2 setup: the service guard is found exactly once', (svcSrc.match(new RegExp(svcGuard.source, 'g')) || []).length === 1);
    const n2 = await runServiceCreate({ [SERVICE]: svcSrc.replace(svcGuard, '\n') });
    check('N-2 negative control: without the service guard, V-2 FAILS (the database is read)', !v2ok(n2), JSON.stringify({ code: n2.r.code, calls: n2.calls.filter((c) => /:/.test(c)) }));

    const off = { [TYPES]: read(TYPES).replace('export const INTAKE_NEW_CLOSED = true;', 'export const INTAKE_NEW_CLOSED = false;') };
    check('N-3 setup: the switch is found', off[TYPES] !== read(TYPES));
    const n3a = await runAction(off);
    const n3b = await runServiceCreate(off);
    check('N-3 negative control: with the switch off, V-1 and V-2 both FAIL', !v1ok(n3a) && !v2ok(n3b), JSON.stringify({ action: n3a.r.code, service: n3b.r.code }));
  }

  console.log(`\nSYLLABUS-V3-CLOSE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  unexpected: ${e && e.stack}`);
  process.exit(1);
});
