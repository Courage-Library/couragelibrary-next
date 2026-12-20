#!/usr/bin/env node
/**
 * ADMIN-UX-17 (owner decision 160) — offline gate: one page per exam (/admin/exams/onboarding?examId=…) instead of the
 * 6-step wizard. No network, no DB: the real components are rendered on the server with the screenshot fixture's rows.
 * Every rule has a negative control (the same rule on a broken copy must FAIL).
 *
 *   X-01 guard first, same options; no exam → /admin/exams        X-09 Overview: blocking, worth doing, passed (folded)
 *   X-02 server bodies unchanged (readiness: ONLY syllabusState)  X-10 Save only with unsaved changes
 *   X-03 Publish off exactly when blocked or already live         X-11 AI prompt button per tab; copied text = promptText
 *   X-04 delete: counts, typed address, red button only there     X-12 top-bar path, no section tabs
 *   X-05 archive: students preparing + status, own confirm        X-13 readiness line on every tab
 *   X-06 ⋯ and Publish are shown to admins only (UI)              X-14 six tabs in order, each with a state
 *   X-07 plain words only                                         X-15 a new exam: the same tabs + Next →
 *   X-08 every server check has plain words + a place to fix it   X-16 the student site does not use any of this
 *
 * Run: node scripts/test_admin_ux17.cjs   [--base=<sha>: also prove that the lane's diff touches no student file]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { execFileSync } = require('child_process');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');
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

const PAGE = 'app/(site)/admin/exams/onboarding/page.tsx';
const ACTIONS = 'app/(site)/admin/exams/actions.ts';
const READINESS = 'services/exam-onboarding/exam-readiness.service.ts';
const LIB = 'lib/admin/exam-page.ts';
const DIR = 'components/admin/exam-page';
const SHELL = `${DIR}/exam-page.tsx`;
const CONFIRMS = `${DIR}/exam-confirms.tsx`;
const OVERVIEW = `${DIR}/tab-overview.tsx`;
const PARTS = `${DIR}/parts.tsx`;
const AI = `${DIR}/ai-prompt-button.tsx`;
const DIALOG = 'components/admin/exam-onboarding/add-exam-dialog.tsx';
const FIXTURE = 'app/(exam-page-fixture)/dev/exam-page-fixture/page.fixture.tsx';
const FILES = fs.readdirSync(path.join(ROOT, DIR)).map((f) => `${DIR}/${f}`);
// RBAC-FIX R-A: roles are permission presets (lib/auth/permissions.ts). "Admin-only" = a key the Staff preset lacks.
const RBAC = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
const STAFF = RBAC.presets.staff.permissions;
const canOf = (perms) => (k) => perms.includes(k);
/** the keys a page's requireAdminPage names (a string or an any-of array) */
const guardKeys = (src) => {
  const m = /requireAdminPage\(\{[^}]*?permission: (\[[^\]]*\]|"[^"]+")/.exec(src);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : null;
};

// ─────────────────────────────────────────────────────────────── a small loader: real sources, stubbed edges
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
const calls = [];
const actionStub = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : async () => (calls.push(String(k)), { success: false, error: 'stub' })) });
const dbTrap = new Proxy({}, {
  get: (_t, k) => {
    if (k === '__esModule') return true;
    throw new Error('a DB client was used');
  },
});
const STUBS = {
  'next/link': { __esModule: true, default: (p) => h('a', p) },
  'next/navigation': {
    useRouter: () => ({ push() {}, refresh() {}, replace() {} }),
    usePathname: () => '/admin/exams/onboarding',
    useSearchParams: () => new URLSearchParams(),
    notFound: () => {
      throw new Error('NOT_FOUND');
    },
    redirect: (to) => {
      throw new Error(`REDIRECT ${to}`);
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
/** the exam page as HTML, with the fixture's rows (sp = the fixture's query) */
const render = (sp = {}, over = {}) =>
  withEnv({ VERCEL_ENV: undefined, EXAM_UX_FIXTURE: '1' }, async () => renderToStaticMarkup(await loader(over)(FIXTURE).default({ searchParams: Promise.resolve(sp) })));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const tag = (html, attr) => (html.match(new RegExp(`<[a-z]+[^>]*\\b${attr}[^>]*>`)) || [''])[0];
const L = loader()(LIB);
const TABS = ['overview', 'details', 'cycle', 'posts', 'syllabus', 'guides'];
const panelOf = (html, key) => {
  const i = html.indexOf(`data-exam-tab="${key}"`);
  const after = TABS[TABS.indexOf(key) + 1];
  const j = after ? html.indexOf(`data-exam-tab="${after}"`) : html.length;
  assert(i > 0 && j > i, `panel ${key}`);
  return html.slice(i, j);
};

/** internal words, any case; and codes such as EXAM_OVERVIEW (capitals only) */
const BANNED = /canonical|projection|projected|authoritative|read model|danger zone|\bstep \d|blueprint|\bslug\b|contract|context hash|onboarding|remediation|resolvab/i;
const CODES = /\b[A-Z]{2,}_[A-Z_]+\b/;
const bannedIn = (t) => {
  const m = t.match(BANNED) || t.match(CODES);
  return m ? m[0] : null;
};

(async () => {
  await test('X-01 the guard runs first with the same options; no exam → /admin/exams; an unknown exam → /admin/exams', async () => {
    const GUARD = '  const viewer = await requireAdminPage({ permission: "exams.edit", path: "/admin/exams/onboarding" });';
    const rule = async (src) => {
      const log = [];
      const run = (allowed, sp, exam) => {
        const answer = { data: exam, error: null, count: 0 };
        const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (ok) => ok(answer) : () => q) });
        const stubs = {
          '@/lib/auth/require-admin': {
            requireAdminPage: async (o) => {
              log.push(`guard ${JSON.stringify(o)}`);
              if (!allowed) throw new Error('GUARD');
              return { can: canOf(STAFF), userEmail: 'x@example.com' }; // RBAC-FIX R-A: a Staff-preset viewer
            },
          },
          '@/lib/supabase/server': { createAdminServerSupabaseClient: () => (log.push('db'), { from: () => q, rpc: () => q }) },
          '@/services/exam-onboarding/exam-onboarding.service': { ExamOnboardingService: {} },
          '@/services/exam-onboarding/exam-readiness.service': { ExamReadinessService: {} },
          '@/lib/exams/category-admin': { listCategoryOptions: async () => [] },
        };
        return loader({ [PAGE]: src }, stubs)(PAGE).default({ searchParams: Promise.resolve(sp) }).then(() => 'rendered', (e) => e.message);
      };
      assert((await run(false, { examId: 'x' })) === 'GUARD' && log.length === 1, `nothing may run before the guard: ${log}`);
      // RBAC-FIX R-A: the same options = the same page key as before (staff could open it: exams.edit, a Staff-preset key)
      assert(log[0] === 'guard {"permission":"exams.edit","path":"/admin/exams/onboarding"}' && STAFF.includes('exams.edit'), log[0]);
      log.length = 0;
      const r = await run(true, {});
      assert(r === 'REDIRECT /admin/exams' && !log.includes('db'), `no exam: ${r}`);
      assert((await run(true, { examId: 'x' }, null)) === 'REDIRECT /admin/exams', 'unknown exam');
    };
    await rule(read(PAGE));
    await fires(() => rule(swap(read(PAGE), GUARD, `  createAdminServerSupabaseClient();\n${GUARD}`)), 'a read before the guard');
    await fires(() => rule(swap(read(PAGE), '  if (!examId) redirect("/admin/exams");', '')), 'no redirect without an exam');
    assert(/\/admin\/exams\/onboarding\?examId=/.test(read('app/(site)/admin/exams/[id]/page.tsx')), '/admin/exams/[id] still leads here');
    return 'executed';
  });

  await test('X-02 server bodies unchanged: actions, onboarding + prompt services; readiness differs ONLY by syllabusState', async () => {
    // Base: main 44ec9a37, which includes EXAM-PUBLISH-ADMIN-ONLY (publishExamAction is admin-only): ACTIONS is pinned to
    // THAT file. This lane itself never changes a server body.
    const PINS = {
      // RBAC-FIX R-A: e790b6a5… → 8b467469… re-pinned (guard names its permission: allowStaff → exams.edit; admin-only →
      // exams.publish / exams.archive / exams.delete, owner-only; no other line changed — gate RBAC-RA checks every key)
      [ACTIONS]: '8b467469495dc2c3',
      'services/exam-onboarding/exam-onboarding.service.ts': '996d1a4c9c14905a',
      'services/exam-onboarding/exam-onboarding-prompt.service.ts': '22c591416763b50b',
      'services/exam-onboarding/exam-onboarding-context-builder.service.ts': 'e5fb05a10548185a',
      'services/exam-onboarding/exam-onboarding-validator.service.ts': 'a497d59e38793ced',
      'services/exam-onboarding/exam-onboarding-importer.service.ts': '87381812157b71b4',
    };
    // the approved read-only addition, as [now, before]: undoing exactly these must give main's file back
    const UNDO = [
      // EXAM-CHECK-SYLLABUS-READ (owner "go", 18 Dec): the read model is read with the PUBLIC client, never the service role
      ["import { createAdminServerSupabaseClient, createPublicServerSupabaseClient } from '@/lib/supabase/server';\n", "import { createAdminServerSupabaseClient } from '@/lib/supabase/server';\n"],
      ["    customSupabase?: any,\n    /** EXAM-CHECK-SYLLABUS-READ: the client for the PUBLIC syllabus read model (tests inject one); default = the student read */\n    // eslint-disable-next-line @typescript-eslint/no-explicit-any\n    readModelClient?: any\n", '    customSupabase?: any\n'],
      ["      // EXAM-CHECK-SYLLABUS-READ (18 Dec): fn_exam_syllabus_read_model is EXECUTE anon + authenticated only (migration 079),\n      // never service_role, so the service-role client got 42501 for EVERY exam since 16 Oct. It is the published, public\n      // read model (no caller-dependent logic): read it exactly as the student pages do, with the public (anon) client.\n      const readModel = readModelClient ?? createPublicServerSupabaseClient();\n      const { data: rm, error: rmErr } = await readModel.rpc('fn_exam_syllabus_read_model', {\n", "      const { data: rm, error: rmErr } = await supabase.rpc('fn_exam_syllabus_read_model', {\n"],
      ["import { errorCode, reportWriteFailure } from '@/lib/ops/write-failure';\n", ''],
      ["/** ADMIN-UX-17: what the published-syllabus read answered; UNAVAILABLE = it could not be read (never \"no syllabus\"). */\nexport type ReadinessSyllabusState = 'AVAILABLE' | 'NO_SYLLABUS' | 'UNAVAILABLE';\n/** ADMIN-UX-17: why it could not be read; null when it was read. */\nexport type ReadinessSyllabusReason = 'READ_FAILED' | 'UNEXPECTED_ANSWER' | null;\n\n", ''],
      ['  /** ADMIN-UX-17 (read-only): lets the page tell "could not check" from "nothing published"; no check reads it */\n  syllabusState: ReadinessSyllabusState;\n  syllabusReason: ReadinessSyllabusReason;\n', ''],
      ['    let syllabusReadError: unknown = null; // ADMIN-UX-17: kept for the reason + the code in the log\n', ''],
      ["      syllabusReadError = rmErr;\n    } catch (err) {\n      syllabusState = 'UNAVAILABLE';\n      syllabusReadError = err;\n    }\n", "    } catch (_) {\n      syllabusState = 'UNAVAILABLE';\n    }\n"],
      ["    // ADMIN-UX-17: the failure was dropped before. Only the error code is logged (no message, no ids).\n    const syllabusReason: ReadinessSyllabusReason = syllabusState !== 'UNAVAILABLE' ? null : syllabusReadError ? 'READ_FAILED' : 'UNEXPECTED_ANSWER';\n    if (syllabusReason) reportWriteFailure({ fn: 'ExamReadinessService.evaluateReadiness', table: 'fn_exam_syllabus_read_model', op: 'rpc', code: errorCode(syllabusReadError) ?? syllabusReason });\n", ''],
      ['      syllabusState,\n      syllabusReason,\n', ''],
    ];
    const rule = (get) => {
      for (const [f, pin] of Object.entries(PINS)) assert(sha(get(f)) === pin, `${f} changed (${sha(get(f))})`);
      let s = get(READINESS);
      for (const [now, before] of UNDO) {
        assert(s.split(now).length === 2, `readiness: the approved addition is missing or repeated: ${now.slice(0, 60)}`);
        s = s.replace(now, () => before);
      }
      assert(sha(s) === 'c2cd1c7f4cd51f4b', `readiness differs from main by more than the approved addition (${sha(s)})`);
    };
    rule(read);
    const broken = (f, a, b) => {
      const s = swap(read(f), a, b);
      return (x) => (x === f ? s : read(x));
    };
    const softer = broken(READINESS, "severity: 'BLOCKING',\n      title: 'Published syllabus'", "severity: 'RECOMMENDED',\n      title: 'Published syllabus'");
    const lower = broken(READINESS, 'isPassed: publishedDocKeys.size >= 4', 'isPassed: publishedDocKeys.size >= 3');
    const action = broken(ACTIONS, 'SEC-1B Q1: admin only', 'opened');
    await fires(() => rule(softer), 'a softer check');
    await fires(() => rule(lower), 'a lower threshold');
    await fires(() => rule(action), 'an action changed');
    return `${Object.keys(PINS).length} files pinned`;
  });

  await test('X-02b syllabusState, executed: read / none / failed / odd answer; only the error code is logged; checks + score unchanged', async () => {
    const { ExamReadinessService } = loader()(READINESS);
    const rows = { exams: { id: 'e', org_id: 'o', title: 'T', slug: 'tt', is_active: false }, conducting_orgs: { id: 'o', name: 'O', is_active: true }, exam_cycles: [{ id: 'c', cycle_year: 2026 }] };
    const db = () => ({
      from: (t) => {
        const r = { data: rows[t] ?? [], error: null, count: 0 };
        const q = new Proxy({}, { get: (_x, k) => (k === 'then' ? (ok) => ok(r) : () => q) });
        return q;
      },
    });
    const run = async (rpc) => {
      const lines = [];
      const keep = console.error;
      console.error = (x) => lines.push(String(x));
      try {
        return { r: await ExamReadinessService.evaluateReadiness('e', null, db(), { rpc }), lines };
      } finally {
        console.error = keep;
      }
    };
    const ok = await run(async () => ({ data: { state: 'AVAILABLE', totals: { topics: 3 }, nodes: [{ kind: 'UNIT' }] }, error: null }));
    const none = await run(async () => ({ data: { state: 'NO_SYLLABUS' }, error: null }));
    const bad = await run(async () => ({ data: null, error: { code: '57014', message: 'private detail' } }));
    const threw = await run(async () => {
      throw new Error('private detail');
    });
    const odd = await run(async () => ({ data: { state: 'WHAT' }, error: null }));
    assert(ok.r.syllabusState === 'AVAILABLE' && ok.r.syllabusReason === null && !ok.lines.length, 'read');
    assert(none.r.syllabusState === 'NO_SYLLABUS' && none.r.syllabusReason === null && !none.lines.length, 'none');
    for (const [x, reason, c] of [[bad, 'READ_FAILED', '57014'], [threw, 'READ_FAILED', 'READ_FAILED'], [odd, 'UNEXPECTED_ANSWER', 'UNEXPECTED_ANSWER']]) {
      assert(x.r.syllabusState === 'UNAVAILABLE' && x.r.syllabusReason === reason, `${reason}: ${x.r.syllabusState}`);
      assert(x.lines.length === 1 && JSON.parse(x.lines[0]).code === c && !/private/.test(x.lines[0]), `log: ${x.lines}`);
    }
    assert(none.r.readinessScore === bad.r.readinessScore && none.r.blockingIssues.length === bad.r.blockingIssues.length && !bad.r.isPublishable, 'a failed read still blocks, with the same score');
    // the page never says "not published" for it
    const b = L.plainCheck({ id: 'CHK_SYL_SUBJECTS_PROJECTED' }, bad.r);
    const n = L.plainCheck({ id: 'CHK_SYL_SUBJECTS_PROJECTED' }, none.r);
    assert(b.title === "Couldn't check the syllabus" && 'reload' in b.fix && n.title === 'No published syllabus' && n.fix.tab === 'syllabus', `${b.title} / ${n.title}`);
    const html = await render({ unreadable: '1' });
    assert(/Couldn't check the syllabus/.test(text(html)) && !/No published syllabus/i.test(text(html)) && /Couldn't check the syllabus/.test(text(panelOf(html, 'syllabus'))), 'unreadable screen');
    // the same for cycles and posts: a failed read is never "none yet", and no cycle form that could add a second cycle
    const offline = async (over) => {
      const x = await render({ unreadable: '1' }, over);
      assert(/Couldn't read the cycles/.test(text(panelOf(x, 'cycle'))) && !/data-tab-form="cycle"/.test(x), 'cycles');
      assert(/Couldn't read the posts/.test(text(panelOf(x, 'posts'))) && !/No posts yet/.test(text(x)), 'posts');
    };
    await offline({});
    const silent = swap(read(`${DIR}/tab-posts.tsx`), '{!posts ? (', '{false ? (').replace('posts.length === 0', '!posts?.length');
    await fires(() => offline({ [`${DIR}/tab-posts.tsx`]: silent }), 'a failed read shown as none');
    assert(/cycleUnreadable=\{Boolean\(cyclesErr\)\}/.test(read(PAGE)) && /posts=\{posts\.error \? null : /.test(read(PAGE)), 'the page passes the failures on');
    return '5 answers';
  });

  await test('X-03 Publish is off exactly when a required check fails or the exam is already live', async () => {
    const rule = async (over) => {
      const P = loader(over)(LIB).publishState;
      for (const isPublishable of [true, false]) {
        for (const isActive of [true, false]) {
          const s = P({ isPublishable, isActive, blockingIssues: isPublishable ? [] : [1, 2] });
          assert(s.disabled === (!isPublishable || isActive) && Boolean(s.reason) === s.disabled, `publishable ${isPublishable} live ${isActive}: ${JSON.stringify(s)}`);
        }
      }
      const btn = tag(await render({}, over), 'data-publish=""');
      assert(/ disabled=""/.test(btn) && /aria-describedby="publish-reason"/.test(btn), `blocked exam: ${btn}`);
      assert(/ disabled=""/.test(tag(await render({ live: '1' }, over), 'data-publish=""')), 'live exam');
    };
    await rule({});
    const on = swap(read(LIB), 'if (!report.isPublishable) return { disabled: true', 'if (!report.isPublishable) return { disabled: false');
    const deaf = swap(read(SHELL), 'disabled={publish.disabled} ', '');
    await fires(() => rule({ [LIB]: on }), 'publish on while blocked');
    await fires(() => rule({ [SHELL]: deaf }), 'the button ignores the state');
    assert(/onClick=\{\(\) => setDialog\("publish"\)\}/.test(read(SHELL)) && /publishExamAction\(exam\.id, cycleId\)/.test(read(CONFIRMS)), 'it opens a confirm; the confirm calls the same action');
    return '4 combinations';
  });

  await test('X-04 delete: the counts; the typed page address; the red button only there and only when allowed', async () => {
    const rule = async (over) => {
      const free = await render({}, over);
      const t = text(free);
      for (const s of ['Student attempts', 'Students preparing', 'Mock tests', 'Questions', 'Type ssc-chsl to confirm']) assert(t.includes(s), `missing: ${s}`);
      const btn = tag(free, 'data-delete-confirm=""');
      assert(/ disabled=""/.test(btn) && /--color-danger-700/.test(btn), `the red button starts off: ${btn}`);
      assert((free.match(/--color-danger-700/g) || []).length === 1, 'one red button on the whole page');
      const used = await render({ used: '1' }, over);
      assert(!/data-delete-confirm/.test(used) && !/to confirm/.test(text(used)), 'in use: no button, nothing to type');
      assert(/1,204 student attempts/.test(text(used)) && /312 students are preparing for it/.test(text(used)), 'in use: plain reasons');
      const src = code(over[CONFIRMS] ?? read(CONFIRMS));
      assert(/const matches = typed\.trim\(\) === exam\.slug;/.test(src) && /if \(!report\?\.eligible \|\| !matches\) return;/.test(src) && /deleteExamDraftAction\(exam\.id, typed\.trim\(\)\)/.test(src), 'the typed address is checked here and sent to the server');
    };
    await rule({});
    const open = swap(read(CONFIRMS), 'const matches = typed.trim() === exam.slug;', 'const matches = true;');
    const always = swap(read(CONFIRMS), '{report?.eligible && (\n            //', '{report && (\n            //');
    await fires(() => rule({ [CONFIRMS]: open }), 'no typed confirm');
    await fires(() => rule({ [CONFIRMS]: always }), 'a delete button while in use');
    for (const f of FILES) if (f !== CONFIRMS) assert(!/deleteExamDraftAction|archiveExamAction|publishExamAction/.test(read(f)), `${f} calls a lifecycle action outside its confirm`);
    return 'free + in use';
  });

  await test('X-05 archive: its own confirm with the status now and the students preparing; nothing to archive on a draft', async () => {
    const rule = async (over) => {
      const live = await render({ live: '1', used: '1' }, over);
      const i = live.indexOf('data-archive-facts');
      assert(i > 0, 'facts');
      const facts = text(live.slice(i, live.indexOf('</dialog>', i)));
      assert(/Status now Live/.test(facts) && /Students preparing 312/.test(facts) && /data-archive-confirm=""/.test(live), facts.slice(0, 200));
      const draft = await render({}, over);
      assert(!/data-archive-confirm=""/.test(draft) && /There is nothing to archive/.test(text(draft)), 'draft');
    };
    await rule({});
    const blind = swap(read(CONFIRMS), '            { key: "preparing", label: "Students preparing", value: preparing },\n', '');
    await fires(() => rule({ [CONFIRMS]: blind }), 'no student count');
    return 'live + draft';
  });

  await test('X-06 the ⋯ menu (logo, archive, delete) and Publish follow their own permissions (RBAC-FIX R-A)', async () => {
    // Owner (default fixture): everything; Admin preset (?admin=1): Change logo only (exams.branding), no Publish /
    // Archive / Delete (owner-only); Staff preset (?staff=1): no menu, no Publish — and told who publishes
    const rule = async (over) => {
      const owner = await render({}, over);
      const admin = await render({ admin: '1' }, over);
      const staff = await render({ staff: '1' }, over);
      for (const a of ['data-row-menu=""', 'data-publish=""', 'data-delete-confirm']) assert(owner.includes(a) && !staff.includes(a), `${a}: not for staff`);
      for (const a of ['data-publish=""', 'data-delete-confirm']) assert(!admin.includes(a), `${a}: owner only`);
      assert(admin.includes('data-row-menu=""'), 'the Admin preset keeps the ⋯ menu (Change logo)');
      assert(/The owner publishes the exam/.test(text(staff)) && /The owner publishes the exam/.test(text(admin)) && /data-tab-save/.test(staff), 'staff and admins still edit, and are told who publishes');
    };
    await rule({});
    const pub = swap(read(SHELL), 'primary={\n              can.publish && (', 'primary={\n              (');
    const menu = swap(read(SHELL), '...(can.delete ? [', '...(true ? [');
    const logo = swap(read(SHELL), '...(can.logo ? [', '...(true ? [');
    await fires(() => rule({ [SHELL]: pub }), 'Publish shown to staff');
    await fires(() => rule({ [SHELL]: menu }), 'Delete in the menu for the Admin preset');
    await fires(() => rule({ [SHELL]: logo }), '⋯ (Change logo) shown to staff');
    assert(/\{ label: "Change logo",[\s\S]{0,160}\{ label: "Archive exam…",[\s\S]{0,160}\{ label: "Delete exam…",[\s\S]{0,60}danger: true \}/.test(read(SHELL)), 'menu items in order');
    // each control's key comes from the guard: publish / archive / delete owner-only (no preset holds them), logo exams.branding
    const P = read(PAGE);
    assert(/publish: viewer\.can\("exams\.publish"\)/.test(P) && /archive: viewer\.can\("exams\.archive"\)/.test(P) && /delete: viewer\.can\("exams\.delete"\)/.test(P) && /logo: viewer\.can\("exams\.branding"\)/.test(P), 'each control from its permission');
    assert(['exams.publish', 'exams.archive', 'exams.delete'].every((k) => RBAC.ownerOnly.includes(k) && !STAFF.includes(k)) && !STAFF.includes('exams.branding') && !RBAC.ownerOnly.includes('exams.branding'), 'owner-only / branding keys as designed');
    return 'UI only; the server decides';
  });

  await test('X-07 plain words only: no internal words or codes on any screen', async () => {
    const rule = async (over) => {
      for (const sp of [{}, { live: '1' }, { used: '1' }, { unreadable: '1' }, { staff: '1', new: '1' }]) {
        const t = text(await render(sp, over));
        const m = bannedIn(t);
        assert(!m, `"${m}" with ${JSON.stringify(sp)}: …${m && t.slice(Math.max(0, t.indexOf(m) - 60), t.indexOf(m) + 40)}`);
      }
    };
    await rule({});
    const step = swap(read(SHELL), 'Publish…', 'Publish Step 6');
    const jargon = swap(read(LIB), 'title: "No mock test yet"', 'title: "Canonical mock blueprint missing"');
    await fires(() => rule({ [SHELL]: step }), 'a step number');
    await fires(() => rule({ [LIB]: jargon }), 'a jargon check');
    return '5 screens';
  });

  await test('X-08 every check the server has: plain words and a real place to fix it; the required guides match the server', async () => {
    const rule = (svc, copy) => {
      const ids = [...new Set([...svc.matchAll(/id: '(CHK_[A-Z_]+)'/g)].map((m) => m[1]))];
      assert(ids.length >= 21, `only ${ids.length} checks found (parser broke?)`);
      const missing = ids.filter((i) => !copy[i]);
      assert(!missing.length, `no plain words for: ${missing.join(', ')}`);
      const stale = Object.keys(copy).filter((i) => !ids.includes(i));
      assert(!stale.length, `words for a check that is gone: ${stale.join(', ')}`);
      for (const [i, c] of Object.entries(copy)) {
        assert(c.title && c.hint && c.passed && c.action && !bannedIn(`${c.title} ${c.hint} ${c.passed} ${c.action}`), `${i}: words`);
        if ('tab' in c.fix) {
          assert(TABS.includes(c.fix.tab) && c.fix.tab !== 'overview', `${i}: tab ${c.fix.tab}`);
          continue;
        }
        const p = c.fix.href('EXAM').split('?')[0];
        const page = `app/(site)${p}/page.tsx`;
        assert(fs.existsSync(path.join(ROOT, page)), `${i}: no page ${p}`);
        // RBAC-FIX R-A: adminOnly ⇔ the page's guard names no key the Staff preset holds
        const keys = guardKeys(read(page));
        assert(keys && keys.length, `${i}: no permission in the page guard of ${p}`);
        assert(Boolean(c.fix.adminOnly) === !keys.some((k) => STAFF.includes(k)), `${i}: adminOnly must match the page's own guard`);
      }
      return ids.length;
    };
    const svc = read(READINESS);
    const n = rule(svc, L.CHECK_COPY);
    await fires(() => rule(`${svc}\n// id: 'CHK_PLANTED_NEW'`, L.CHECK_COPY), 'a new server check without words');
    await fires(() => rule(svc, { ...L.CHECK_COPY, CHK_LRN_UNITS_MAPPED: { ...L.CHECK_COPY.CHK_LRN_UNITS_MAPPED, fix: { href: () => '/admin/coverage' } } }), 'an admin-only page offered to staff');
    const at = svc.indexOf('CORE_BLOCKING_MODULES: ExamModuleKey[] = [');
    const core = [...svc.slice(at, svc.indexOf('];', at)).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    assert(at > 0 && JSON.stringify(core) === JSON.stringify([...L.REQUIRED_GUIDES]), `required guides: ${core}`);
    return `${n} checks`;
  });

  await test('X-09 Overview: Blocking first, then Worth doing, then the passed checks folded; counts and Fix buttons', async () => {
    const rule = async (over) => {
      const p = panelOf(await render({}, over), 'overview');
      const at = ['data-checks="blocking"', 'data-checks="advice"', 'data-checks="passed"'].map((x) => p.indexOf(x));
      assert(at.every((x, i) => x > 0 && (!i || x > at[i - 1])), `order ${at}`);
      const t = text(p);
      assert(/Blocking \( ?2 ?\)/.test(t) && /Worth doing \( ?6 ?\)/.test(t) && /13 checks? ?s? passed —/.test(t), `counts: ${t.slice(0, 300)}`);
      assert(/<details data-checks="passed">/.test(p), 'passed checks folded');
      assert((p.match(/data-fix="syllabus"/g) || []).length === 2 && (p.match(/data-fix=/g) || []).length === 8, 'a fix for each');
    };
    await rule({});
    const s = read(OVERVIEW);
    const block = s.slice(s.indexOf('      {blocking.length > 0 && ('), s.indexOf('      {advice.length > 0 && ('));
    const late = swap(swap(s, block, ''), '      {passed.length > 0 && (', `${block}      {passed.length > 0 && (`);
    await fires(() => rule({ [OVERVIEW]: late }), 'blocking after advice');
    return '2 + 6 + 13';
  });

  await test('X-10 Save is on only with unsaved changes (Details, Cycle & dates, a post)', async () => {
    const rule = async (over) => {
      const html = await render({}, over);
      const saves = html.match(/<button[^>]*data-tab-save=""[^>]*>/g) || [];
      assert(saves.length === 2 && saves.every((b) => / disabled=""/.test(b)), `nothing changed: ${saves.length}`);
      assert((text(html).match(/No unsaved changes/g) || []).length === 2, '"No unsaved changes"');
      const { SaveRow } = loader(over)(PARTS);
      const on = renderToStaticMarkup(h(SaveRow, { dirty: true, saving: false }));
      assert(!/ disabled=""/.test(tag(on, 'data-tab-save=""')) && /You have unsaved changes/.test(on), 'changed → on');
      assert(/ disabled=""/.test(tag(renderToStaticMarkup(h(SaveRow, { dirty: true, saving: true })), 'data-tab-save=""')), 'off while saving');
    };
    await rule({});
    const always = swap(read(PARTS), 'disabled={!dirty || saving}', 'disabled={saving}');
    await fires(() => rule({ [PARTS]: always }), 'always on');
    assert(/const dirty = !same\(form, base\);/.test(read(`${DIR}/use-draft.ts`)), 'dirty = the form differs from what is saved');
    for (const f of ['tab-details.tsx', 'tab-cycle.tsx']) assert(/const \{ form, set, dirty \} = draft;/.test(read(`${DIR}/${f}`)) && /<SaveRow dirty=\{dirty\}/.test(read(`${DIR}/${f}`)), f);
    assert(/disabled=\{!changed \|\| busy\} data-post-save/.test(read(`${DIR}/tab-posts.tsx`)), 'post');
    assert(/hidden=\{t\.key !== tab\}/.test(read(SHELL)), 'tabs stay mounted: a change survives a look at another tab');
    return 'both states';
  });

  await test('X-11 a small AI prompt button on every tab; no version / hash labels; what is copied is exactly the server text', async () => {
    const rule = async (over) => {
      const html = await render({}, over);
      for (const k of TABS) assert(panelOf(html, k).includes(`data-ai-prompt="${k}"`), `no button on ${k}`);
      assert(/✦<\/span> AI prompt for details/.test(html), 'label');
      const src = code(over[AI] ?? read(AI));
      assert(/await navigator\.clipboard\.writeText\(promptText\);/.test(src) && /setPromptText\(res\.promptText\)/.test(src), 'copied text = promptText');
    };
    await rule({});
    const edited = swap(read(AI), 'writeText(promptText)', 'writeText(promptText.slice(100))');
    await fires(() => rule({ [AI]: edited }), 'the copied text edited');
    for (const f of [...FILES, LIB, PAGE]) assert(!/promptVersion|contextHash|stepName/.test(read(f)), `${f}: version / hash / step name`);
    assert(JSON.stringify(TABS.map((k) => L.AI_PROMPT[k].step)) === '[6,1,2,3,4,5]', 'the server prompt numbers are unchanged');
    return '6 tabs';
  });

  await test('X-12 top bar: Exams / <exam name>; no section tabs on this page; the Exams sidebar item stays active', async () => {
    const load = loader();
    const N = load('lib/admin/nav.ts');
    const { AdminSectionBar } = load('components/admin/admin-section-bar.tsx');
    const C = load('lib/admin/crumb-label.ts');
    const P = '/admin/exams/onboarding';
    const rule = (nav) => {
      const c = N.breadcrumbs(P, nav);
      assert(JSON.stringify(c.map((x) => x.label)) === '["Exams","Exam"]' && c[0].href === '/admin/exams', JSON.stringify(c));
      assert(C.withCrumbLabel(c, 'SSC CHSL').map((x) => x.label).join(' / ') === 'Exams / SSC CHSL', 'renamed');
      assert(renderToStaticMarkup(h(AdminSectionBar, { nav, pathname: P })) === '', 'no section tabs');
      assert(N.activeHref(P, nav) === '/admin/exams' && !N.searchEntries(nav).some((e) => e.href === P), 'sidebar + Ctrl-K');
    };
    // RBAC-FIX R-A: visibleNav(can, flags) — the Owner, the Admin preset and the Staff preset
    for (const perms of [RBAC.all, RBAC.presets.admin.permissions, STAFF]) rule(N.visibleNav(canOf(perms), { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: true, PAYMENTS: false }));
    const bare = (it) => (it.href === '/admin/exams' ? { ...it, tabs: it.tabs.map((t) => ({ ...t, pages: undefined })) } : it);
    await fires(() => rule(N.ADMIN_NAV.map((g) => ({ ...g, items: g.items.map(bare) }))), 'nav without the page entry');
    assert(/<AdminCrumbLabel label=\{exam\.title\} \/>/.test(read(SHELL)), 'the page names itself');
    assert(renderToStaticMarkup(h(AdminSectionBar, { nav: N.ADMIN_NAV, pathname: '/admin/exams' })).includes('Conducting bodies'), 'the list keeps its tabs');
    return 'owner + admin + staff';
  });

  await test('X-13 the readiness line is on every tab: the percentage, what blocks, See all checks', async () => {
    const rule = async (over) => {
      for (const tab of TABS) {
        const html = await render({ tab }, over);
        const i = html.indexOf('data-readiness-line=""');
        const j = html.indexOf('role="tablist"');
        assert(i > 0 && i < j, `${tab}: the line is above the tabs`);
        const t = text(html.slice(i, j));
        assert(/69 ?%/.test(t) && /2 things block publishing: no published syllabus · syllabus units not linked to topics/.test(t) && /See all checks/.test(t), `${tab}: ${t}`);
      }
      assert(/Live for students\. 1 thing worth doing\./.test(text(await render({ live: '1' }, over))), 'live');
    };
    await rule({});
    const partly = swap(read(SHELL), '{report.readinessScore}%', '{tab === "overview" ? `${report.readinessScore}%` : ""}');
    await fires(() => rule({ [SHELL]: partly }), 'only on Overview');
    return '6 tabs + live';
  });

  await test('X-14 six tabs in order, each with its state in colour AND words; one open at a time; old ?step= links', async () => {
    const rule = async (over) => {
      const html = await render({}, over);
      const ids = [...html.matchAll(/role="tab" id="exam-tab-([a-z]+)"/g)].map((m) => m[1]);
      assert(JSON.stringify(ids) === JSON.stringify(TABS), `tabs ${ids}`);
      const st = [...html.matchAll(/data-tab-state="([a-z]+)"/g)].map((m) => m[1]);
      assert(JSON.stringify(st) === JSON.stringify(['blocked', 'ok', 'advice', 'advice', 'blocked', 'advice']), `states ${st}`);
      const t = text(html);
      assert((t.match(/\( ?something required is missing ?\)/g) || []).length === 2 && /\( ?all done ?\)/.test(t), 'the state is said, not only coloured');
      const open = TABS.filter((k) => html.includes(`<div data-exam-tab="${k}"`));
      assert(open.join() === 'overview' && /role="tabpanel" aria-labelledby="exam-tab-overview"/.test(html), `open: ${open}`);
    };
    await rule({});
    const five = swap(read(LIB), '  { key: "posts", label: "Posts" },\n', '');
    const hidden = swap(read(LIB), '  mark(report.warnings, "advice");\n  mark(report.blockingIssues, "blocked");', '  mark(report.blockingIssues, "blocked");\n  mark(report.warnings, "advice");');
    await fires(() => rule({ [LIB]: five }), 'a tab missing');
    // phone: each tab's hidden state text has its own positioned box (else it widens the page by its off-screen place)
    const boxed = (html) => assert((html.match(/<span class="relative [^"]*"><span aria-hidden="true"[^>]*data-tab-state=/g) || []).length === TABS.length, 'hidden text outside the tab row');
    boxed(await render());
    const loose = await render({}, { [SHELL]: swap(read(SHELL), '<span className="relative inline-flex items-center gap-2">', '<span className="inline-flex items-center gap-2">') });
    await fires(() => boxed(loose), 'hidden text not boxed');
    await fires(() => rule({ [LIB]: hidden }), 'advice hides a blocker');
    assert(L.parseExamTab('posts') === 'posts' && L.parseExamTab(undefined, '4') === 'syllabus' && L.parseExamTab('zzz') === 'overview' && L.parseExamTab(undefined) === 'overview', 'the address');
    return 'order + states';
  });

  await test('X-15 a new exam: Add exam opens its page; the same tabs with Next → in order; nothing extra otherwise', async () => {
    const rule = async (over) => {
      const steps = [];
      for (const tab of TABS) {
        const html = await render({ new: '1', tab }, over);
        const t = text(html.slice(html.indexOf('data-new-exam-next'), html.indexOf('<dialog', html.indexOf('data-new-exam-next'))));
        steps.push((t.match(/Next: (Cycle & dates|[A-Z][a-z]+)|Back to Overview/) || [])[0]);
      }
      assert(steps.join('|') === 'Next: Details|Next: Cycle & dates|Next: Posts|Next: Syllabus|Next: Guides|Back to Overview', steps.join('|'));
      assert(!/data-new-exam-next/.test(await render({}, over)), 'not on an existing exam');
    };
    await rule({});
    const always = swap(read(SHELL), '{isNew && (', '{(');
    await fires(() => rule({ [SHELL]: always }), 'Next on every exam');
    const dialog = (s) => assert(/router\.push\(`\/admin\/exams\/onboarding\?examId=\$\{encodeURIComponent\(res\.data\.examId\)\}&new=1`\);/.test(s) && !/Open guides/.test(s), 'Add exam → the new page');
    dialog(read(DIALOG));
    const plain = swap(read(DIALOG), '&new=1', '');
    await fires(() => dialog(plain), 'without the guidance');
    assert(/isNew=\{params\.new === "1"\}/.test(read(PAGE)), 'page');
    return 'in order';
  });

  await test('X-16 the student site is untouched: nothing outside the admin uses this page; the wizard is gone; fixture only in fixture builds', async () => {
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []));
    const admin = (f) => /^(app\/\(site\)\/admin\/|components\/admin\/|lib\/admin\/|app\/\(exam-page-fixture\)\/)/.test(f);
    const rule = (files) => {
      const bad = files.filter(([f, s]) => !admin(f) && /components\/admin\/exam-page|lib\/admin\/exam-page/.test(s)).map(([f]) => f);
      assert(!bad.length, `used outside the admin: ${bad}`);
    };
    const src = ['app', 'components', 'lib', 'services'].flatMap(walk).map((f) => [f, read(f)]);
    rule(src);
    await fires(() => rule([...src, ['app/(site)/exams/x.tsx', 'import { ExamPage } from "@/components/admin/exam-page/exam-page";']]), 'a student page using it');
    for (const gone of ['exam-onboarding-wizard.tsx', 'exam-danger-zone.tsx', 'ai-prompt-modal.tsx', 'steps']) assert(!fs.existsSync(path.join(ROOT, 'components/admin/exam-onboarding', gone)), `${gone} is still there`);
    const fx = walk('app/(exam-page-fixture)');
    assert(fx.length === 2 && fx.every((f) => /\.fixture\.tsx$/.test(f)), `fixture files: ${fx}`);
    for (const env of [{ VERCEL_ENV: 'production', EXAM_UX_FIXTURE: '1' }, { VERCEL_ENV: undefined, EXAM_UX_FIXTURE: undefined }]) {
      const r = await withEnv(env, () => loader()(FIXTURE).default({ searchParams: Promise.resolve({}) }).then(() => 'rendered', (e) => e.message));
      assert(r === 'NOT_FOUND', `fixture with ${JSON.stringify(env)}: ${r}`);
    }
    assert(calls.length === 0, `rendering called an action: ${calls}`);
    const base = (process.argv.find((a) => a.startsWith('--base=')) || '').slice(7);
    if (!base) return 'structure';
    const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const diff = [...new Set([...git('diff', '--name-only', base), ...git('ls-files', '--others', '--exclude-standard')])];
    const OK = [READINESS, 'scripts/', '.github/workflows/ci-gates.yml'];
    const out = diff.filter((f) => !admin(f) && !OK.some((o) => f.startsWith(o)));
    assert(!out.length, `outside the lane: ${out.join(', ')}`);
    return `${diff.length} files changed since ${base.slice(0, 8)}, none on the student site`;
  });

  console.log(`\nADMIN-UX-17: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
