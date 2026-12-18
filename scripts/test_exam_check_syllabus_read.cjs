#!/usr/bin/env node
/**
 * EXAM-CHECK-SYLLABUS-READ (owner bug, 18 Dec 2026) — offline gate. No network, no DB: the REAL sources are loaded with
 * stubbed edges. Every rule has a negative control (the same rule on a broken copy must FAIL).
 *
 * The bug: the exam page's readiness checks read fn_exam_syllabus_read_model with the SERVICE-ROLE client, but that function
 * is EXECUTE anon + authenticated only (migration 079) → 42501 "permission denied" for EVERY exam since 16 Oct, shown as
 * "Couldn't check the syllabus" + "Couldn't check the syllabus topics", which blocks Publish. Reload looked like it did
 * nothing (router.refresh with no visible state, and the same 42501 came back).
 *
 *   S-1 regression: service-role read model = 42501, public read model = AVAILABLE → both syllabus checks pass
 *       (the OLD code, reading on the main client, gives "Couldn't check" — the negative control)
 *   S-2 the default read-model client is the PUBLIC (anon) client, never the service role; no readiness rpc on `supabase.`
 *   S-3 a failed read still says "Couldn't check" + Reload, still blocks, and logs ONE line: tag + 42501, no message, no id
 *   S-4 nothing published is still "No published syllabus" (not "Couldn't check")
 *   S-5 Reload re-runs the server reads in a transition (router.refresh) and shows "Checking…", off, while it runs
 *   S-6 the student exam pages are untouched by this lane (they already read the model with the public client)
 *
 * Run: node scripts/test_exam_check_syllabus_read.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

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
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1500)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const fires = async (rule, label) => {
  let threw = false;
  try {
    await rule();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 70)}" not in the source`), { setup: true });
  return src.replace(a, () => b);
};

const READINESS = 'services/exam-onboarding/exam-readiness.service.ts';
const LIB = 'lib/admin/exam-page.ts';
const DIR = 'components/admin/exam-page';
const SHELL = `${DIR}/exam-page.tsx`;
const PARTS = `${DIR}/parts.tsx`;
const FIXTURE = 'app/(exam-page-fixture)/dev/exam-page-fixture/page.fixture.tsx';
const READ_MODEL_RPC = "rpc('fn_exam_syllabus_read_model'";

// ─────────────────────────────────────────────────────────────── loader: real sources, stubbed edges
const h = React.createElement;
const dbTrap = new Proxy({}, {
  get: (_t, k) => {
    if (k === '__esModule') return true;
    throw new Error('a DB client was used');
  },
});
const actionStub = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : async () => ({ success: false, error: 'stub' })) });
const STUBS = {
  'next/link': { __esModule: true, default: (p) => h('a', p) },
  'next/navigation': {
    useRouter: () => ({ push() {}, refresh() {}, replace() {} }),
    usePathname: () => '/admin/exams/onboarding',
    useSearchParams: () => new URLSearchParams(),
    notFound: () => {
      throw new Error('NOT_FOUND');
    },
  },
  '@/app/(site)/admin/exams/actions': actionStub,
  '@/components/admin/logos/logo-drawer': { LogoDrawer: () => null },
  '@/lib/supabase/server': dbTrap,
  '@/lib/supabase/client': dbTrap,
  'server-only': {},
};
function loader(over = {}, stubs = {}) {
  const cache = {};
  const all = { ...STUBS, ...stubs };
  const resolve = (from, spec) => {
    const base = spec.startsWith('@/') ? spec.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (fs.existsSync(path.join(ROOT, c)) && fs.statSync(path.join(ROOT, c)).isFile()) return c;
    throw new Error(`cannot resolve ${spec} from ${from}`);
  };
  const load = (rel) => {
    if (cache[rel]) return cache[rel].exports;
    const file = path.join(ROOT, rel);
    const js = ts.transpileModule(over[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache[rel] = m;
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (spec) => (spec in all ? all[spec] : spec.startsWith('@/') || spec.startsWith('.') ? load(resolve(rel, spec)) : require(spec));
    m._compile(js, file);
    return m.exports;
  };
  return load;
}
async function withEnv(env, fn) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const put = (o) => {
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  put(env);
  try {
    return await fn();
  } finally {
    put(saved);
  }
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

// ─────────────────────────────────────────────────────────────── the production answers, as seen on 18 Dec (step 0)
const DENIED = { code: '42501', message: 'permission denied for function fn_exam_syllabus_read_model', details: null, hint: null };
const AVAILABLE = { state: 'AVAILABLE', totals: { topics: 59 }, nodes: Array.from({ length: 59 }, () => ({ kind: 'UNIT' })) };
const EXAM_ID = '00000000-0000-4000-8000-0000000000c1';
const rows = { exams: { id: EXAM_ID, org_id: 'o', title: 'SSC CGL', slug: 'ssc-cgl', is_active: true }, conducting_orgs: { id: 'o', name: 'O', is_active: true }, exam_cycles: [{ id: 'c', cycle_year: 2026 }] };
/** a fake client: table reads answer `rows`; rpc answers `rpcAnswer` (and counts the calls) */
function client(label, rpcAnswer, seen) {
  return {
    label,
    rpc: async (fn) => {
      seen.push(`${label}:${fn}`);
      return typeof rpcAnswer === 'function' ? rpcAnswer() : rpcAnswer;
    },
    from: (t) => {
      const r = { data: rows[t] ?? [], error: null, count: 0 };
      const q = new Proxy({}, { get: (_x, k) => (k === 'then' ? (ok) => ok(r) : () => q) });
      return q;
    },
  };
}
/** evaluateReadiness with the server module stubbed: admin = service role (42501), public = anon (the student read) */
async function evaluate({ src, readModelAnswer = { data: AVAILABLE, error: null }, inject = false } = {}) {
  const seen = [];
  const lines = [];
  const admin = client('service_role', { data: null, error: DENIED }, seen);
  const pub = client('anon', readModelAnswer, seen);
  const server = {
    createAdminServerSupabaseClient: () => (seen.push('factory:admin'), admin),
    createPublicServerSupabaseClient: () => (seen.push('factory:public'), pub),
  };
  const { ExamReadinessService } = loader(src ? { [READINESS]: src } : {}, { '@/lib/supabase/server': server })(READINESS);
  const keep = console.error;
  console.error = (x) => lines.push(String(x));
  try {
    // the exam page passes the service-role client as customSupabase (onboarding/page.tsx); tests may inject the read model
    const r = await ExamReadinessService.evaluateReadiness(EXAM_ID, null, admin, inject ? pub : undefined);
    return { r, seen, lines };
  } finally {
    console.error = keep;
  }
}
const L = loader()(LIB);
const SYL = ['CHK_SYL_SUBJECTS_PROJECTED', 'CHK_SYL_TOPICS_PROJECTED'];
const OLD_READ = "      const { data: rm, error: rmErr } = await supabase.rpc('fn_exam_syllabus_read_model', {";
const NEW_READ = "      const { data: rm, error: rmErr } = await readModel.rpc('fn_exam_syllabus_read_model', {";

(async () => {
  await test('S-1 regression: service role = 42501, public read = AVAILABLE → both syllabus checks pass (old code: "Couldn\'t check")', async () => {
    const rule = async (src) => {
      const { r, lines } = await evaluate({ src });
      assert(r.syllabusState === 'AVAILABLE' && r.syllabusReason === null, `syllabusState ${r.syllabusState} / ${r.syllabusReason}`);
      const done = new Set(r.completedChecks.map((c) => c.id));
      for (const id of SYL) assert(done.has(id), `${id} not passed`);
      const shown = r.blockingIssues.map((c) => L.plainCheck(c, r).title);
      assert(!shown.some((t) => /Couldn't check/.test(t)), `still shown: ${shown}`);
      assert(!lines.length, `no failure line on a good read: ${lines}`);
    };
    await rule(read(READINESS));
    // the exact production failure: the old read on the main (service-role) client
    const old = swap(read(READINESS), NEW_READ, OLD_READ);
    await fires(() => rule(old), 'the read on the service-role client (the 18 Dec bug)');
    const { r } = await evaluate({ src: old });
    const titles = r.blockingIssues.filter((c) => SYL.includes(c.id)).map((c) => L.plainCheck(c, r).title);
    assert(titles.join(' | ') === "Couldn't check the syllabus | Couldn't check the syllabus topics" && !r.isPublishable, `old code reproduces the owner's screen: ${titles}`);
    return '42501 reproduced on the old code; passes on the fix';
  });

  await test('S-2 the read model is read with the PUBLIC client by default — never the service role', async () => {
    const rule = async (src) => {
      const { seen } = await evaluate({ src });
      assert(seen.includes('anon:fn_exam_syllabus_read_model'), `public client not used: ${seen}`);
      assert(!seen.includes('service_role:fn_exam_syllabus_read_model'), `service role called the read model: ${seen}`);
      const s = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');
      assert((s.match(/fn_exam_syllabus_read_model'/g) || []).length === 2 && !new RegExp(`\\bsupabase\\.${READ_MODEL_RPC.replace(/[()]/g, '\\$&')}`).test(s), 'one read, never on `supabase.`');
      assert(/const readModel = readModelClient \?\? createPublicServerSupabaseClient\(\);/.test(s), 'default = public client');
    };
    await rule(read(READINESS));
    await fires(() => rule(swap(read(READINESS), 'readModelClient ?? createPublicServerSupabaseClient()', 'readModelClient ?? supabase')), 'default = the main client');
    await fires(() => rule(swap(read(READINESS), 'readModelClient ?? createPublicServerSupabaseClient()', 'readModelClient ?? createAdminServerSupabaseClient()')), 'default = a new service-role client');
    // injected (tests): the injected client is the one used
    const inj = await evaluate({ inject: true });
    assert(inj.r.syllabusState === 'AVAILABLE' && !inj.seen.includes('factory:public'), `injected: ${inj.seen}`);
    // every caller still passes its own client as the 3rd argument only (no caller forces a service-role read model)
    const callers = ['app/(site)/admin/exams/onboarding/page.tsx', 'app/(site)/admin/exams/actions.ts', 'services/exam-onboarding/exam-onboarding.service.ts', 'services/exam-onboarding/exam-onboarding-importer.service.ts'];
    for (const f of callers) for (const m of read(f).matchAll(/evaluateReadiness\(([^)]*)\)/g)) assert(m[1].split(',').length <= 3, `${f}: a 4th argument ${m[1]}`);
    return `${callers.length} callers use the default`;
  });

  await test('S-3 a real read failure: "Couldn\'t check" + Reload, still blocks, ONE log line (tag + 42501, no message, no id)', async () => {
    const rule = async (src) => {
      const { r, lines } = await evaluate({ src, readModelAnswer: { data: null, error: DENIED } });
      assert(r.syllabusState === 'UNAVAILABLE' && r.syllabusReason === 'READ_FAILED' && !r.isPublishable, `${r.syllabusState} ${r.syllabusReason}`);
      const b = L.plainCheck({ id: SYL[0] }, r);
      assert(b.title === "Couldn't check the syllabus" && 'reload' in b.fix && b.action === 'Reload', `${b.title}`);
      assert(lines.length === 1, `one line: ${lines.length}`);
      const j = JSON.parse(lines[0]);
      assert(j.tag === 'ops.write_failure' && j.code === '42501' && j.table === 'fn_exam_syllabus_read_model' && j.op === 'rpc' && j.fn === 'ExamReadinessService.evaluateReadiness', lines[0]);
      assert(!/permission denied|ssc-cgl|SSC CGL/i.test(lines[0]) && !lines[0].includes(EXAM_ID) && Object.keys(j.ids).length === 0, `no message / ids: ${lines[0]}`);
    };
    await rule(read(READINESS));
    const LOG = "    if (syllabusReason) reportWriteFailure({ fn: 'ExamReadinessService.evaluateReadiness', table: 'fn_exam_syllabus_read_model', op: 'rpc', code: errorCode(syllabusReadError) ?? syllabusReason });\n";
    await fires(() => rule(swap(read(READINESS), LOG, '')), 'the failure line removed');
    await fires(() => rule(swap(read(READINESS), 'code: errorCode(syllabusReadError) ?? syllabusReason', 'code: String((syllabusReadError as { message?: string })?.message)')), 'the message logged instead of the code');
    // a throw (network) is a failure too, never "no syllabus"
    const thrown = await evaluate({ readModelAnswer: () => { throw new Error('fetch failed'); } });
    assert(thrown.r.syllabusState === 'UNAVAILABLE' && thrown.lines.length === 1 && !/fetch failed/.test(thrown.lines[0]), 'a throw');
    return 'code-only line pinned';
  });

  await test('S-4 negative control: nothing published is still "No published syllabus" and still blocks', async () => {
    const { r, lines } = await evaluate({ readModelAnswer: { data: { state: 'NO_SYLLABUS', nodes: [], totals: null }, error: null } });
    assert(r.syllabusState === 'NO_SYLLABUS' && !r.isPublishable && !lines.length, `${r.syllabusState}`);
    const c = r.blockingIssues.find((x) => x.id === SYL[0]);
    assert(c && L.plainCheck(c, r).title === 'No published syllabus' && L.plainCheck(c, r).fix.tab === 'syllabus', 'not published');
    const noTopics = await evaluate({ readModelAnswer: { data: { state: 'AVAILABLE', totals: { topics: 0 }, nodes: [] }, error: null } });
    assert(noTopics.r.blockingIssues.some((x) => x.id === SYL[1]) && !noTopics.r.isPublishable, 'a syllabus with no linked topics still blocks');
    return 'checks are not weakened';
  });

  await test('S-5 Reload re-runs the server reads (router.refresh in a transition) and shows "Checking…", off, while it runs', async () => {
    // (a) the button itself, both states
    const P = loader()(PARTS);
    const idle = renderToStaticMarkup(h(P.ReloadButton, { onReload() {}, checking: false, className: 'x', 'data-fix': 'reload' }, 'Reload'));
    const busy = renderToStaticMarkup(h(P.ReloadButton, { onReload() {}, checking: true, className: 'x', 'data-fix': 'reload' }, 'Reload'));
    assert(/>Reload</.test(idle) && !/disabled/.test(idle) && /aria-busy="false"/.test(idle), idle);
    assert(/>Checking…</.test(busy) && /disabled=""/.test(busy) && /aria-busy="true"/.test(busy) && /data-fix="reload"/.test(busy), busy);
    // (b) executed: the page's Reload starts a transition that calls router.refresh (captured from the real Overview props)
    const rule = async (shell) => {
      const log = [];
      let props = null;
      const reactStub = { ...React, __esModule: true, default: React, useTransition: () => [false, (fn) => (log.push('transition'), fn())] };
      const stubs = {
        react: reactStub,
        'next/navigation': { ...STUBS['next/navigation'], useRouter: () => ({ push() {}, replace() {}, refresh: () => log.push('refresh') }) },
        './tab-overview': { TabOverview: (p) => ((props = p), null) },
      };
      await withEnv({ VERCEL_ENV: undefined, EXAM_UX_FIXTURE: '1' }, async () => renderToStaticMarkup(await loader({ [SHELL]: shell }, stubs)(FIXTURE).default({ searchParams: Promise.resolve({ unreadable: '1' }) })));
      assert(props && typeof props.onReload === 'function' && props.checking === false, 'Overview gets onReload + checking');
      props.onReload();
      assert(log.join(',') === 'transition,refresh', `reload: ${log}`);
      // every Reload on the page (Overview + the three unreadable tabs) gets the same checking state
      for (const tab of ['TabOverview', 'TabCycle', 'TabPosts', 'TabSyllabus']) assert(new RegExp(`<${tab}[^>]*onReload=\\{reload\\} checking=\\{checking\\}`).test(shell), `${tab} without checking`);
    };
    await rule(read(SHELL));
    await fires(() => rule(swap(read(SHELL), 'const reload = () => startChecking(() => router.refresh());', 'const reload = () => router.refresh();')), 'the old Reload (no transition)');
    await fires(() => rule(swap(read(SHELL), 'const reload = () => startChecking(() => router.refresh());', 'const reload = () => startChecking(() => {});')), 'a Reload that re-renders without a server refresh');
    // (c) rendered: the owner's screen while checking
    const busyHtml = await withEnv({ VERCEL_ENV: undefined, EXAM_UX_FIXTURE: '1' }, async () => {
      const reactStub = { ...React, __esModule: true, default: React, useTransition: () => [true, (fn) => fn()] };
      return renderToStaticMarkup(await loader({}, { react: reactStub })(FIXTURE).default({ searchParams: Promise.resolve({ unreadable: '1' }) }));
    });
    const t = text(busyHtml);
    assert((t.match(/Checking…/g) || []).length >= 2 && /data-fix="reload"[^>]*>|<button[^>]*data-fix="reload"/.test(busyHtml), `"Checking…" shown: ${(t.match(/Checking…/g) || []).length}`);
    assert(/Couldn't check the syllabus/.test(t), 'the message stays while checking');
    const busyParts = swap(read(PARTS), '{checking ? CHECKING_LABEL : children}', '{children}');
    const P2 = loader({ [PARTS]: busyParts })(PARTS);
    await fires(() => assert(/Checking…/.test(renderToStaticMarkup(h(P2.ReloadButton, { onReload() {}, checking: true, className: 'x' }, 'Reload'))), 'label'), 'no "Checking…" label');
    return 'executed';
  });

  await test('S-6 the student exam pages are untouched: they already read the model with the public client', async () => {
    // lib/learning + course.service read it with `pub` (the public client) — unchanged by this lane
    const course = read('services/learning/course.service.ts');
    assert(/pub\.rpc\("fn_exam_syllabus_read_model"/.test(course) && /createPublicServerSupabaseClient/.test(course), 'course.service reads with the public client');
    // this lane's files are admin files only
    const LANE = [READINESS, LIB, SHELL, PARTS, `${DIR}/tab-overview.tsx`, `${DIR}/tab-cycle.tsx`, `${DIR}/tab-posts.tsx`, `${DIR}/tab-syllabus.tsx`];
    for (const f of LANE) assert(!/^app\/\(site\)\/(exams|learn|courses)\//.test(f), f);
    return 'student read path unchanged';
  });

  console.log(`EXAM-CHECK-SYLLABUS-READ: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
