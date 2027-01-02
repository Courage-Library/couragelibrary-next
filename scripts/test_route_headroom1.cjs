#!/usr/bin/env node
/**
 * ROUTE-HEADROOM-1 gate (owner D1–D4, 2 Jan 2027) — offline, source + react-dom/server, no network, no DB.
 * The lane freed first-load JS on /exams/[slug] and the lesson route without changing behaviour or looks. This keeps the
 * savings in place and proves the moved pieces still work the same.
 *   RH-1 E1 exam page: AddExamButton and MockMediumFilter import no class merger (pill-button / cn / lib/utils /
 *        tailwind-merge / clsx); exam-home resolves their classes with pillClasses() on the server; rendered, the add
 *        button is the PillButton primary pill and the filter's options are the outline pills (pressed + bg-primary-50)
 *   RH-2 exam page client JS: no module under any client boundary of /exams/[slug] reaches the class merger
 *   RH-3 L1 lesson route: no SERVER module of /learn/[...path] or /hi/learn/[...path] imports lucide-react (its Icon is
 *        "use client": one server import ships it to the browser) — server pages draw icons from
 *        components/icons/server-lucide.ts (render-equality: UI-ICONS-1 IC-10)
 *   RH-4 L2 lesson islands: lesson-reader-client / lesson-complete / lesson-quick-check import no server action (type
 *        imports only); master-lesson-page passes recordReadingAction / completeLessonAction / answerQuickCheckAction
 *        as props, the renderer hands the quick-check action on
 *   RH-5 owner condition: every passed action does its own checks INSIDE its body, before it reads or writes —
 *        recordReadingAction + completeLessonAction: input validation, the session read, signed-in only, then the
 *        session-client RPC; answerQuickCheckAction: input validation, the session read, the signed-in RPC, an unread
 *        session refused, the visitor path only after the access policy (canAccess LESSON)
 *   RH-6 negative controls (each broken variant must fail its check)
 *   RH-7 no client module reaches components/icons/server-lucide.ts, directly or through a shared component (in a browser
 *        bundle it costs more than lucide-react, whose Icon is already shared: ui/badge + ui/progress on it grew /mistakes,
 *        /expo, /pricing and /learn by 17–117 B). The lesson page takes its status icon from learning/lesson-status.tsx
 * Run: node scripts/test_route_headroom1.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, read, loadTs, render, h, runner, assert, mut, controls } = require('./lib/ui0-harness.cjs');

const R = runner('ROUTE-HEADROOM-1 — exam page without the class merger, lesson page without client icons or client action imports');

const F = {
  add: 'components/exams/add-exam-button.tsx',
  filter: 'components/exams/mock-medium-filter.tsx',
  home: 'components/exams/exam-home.tsx',
  pill: 'components/ui/pill-button.tsx',
  examPage: 'app/(site)/exams/[slug]/page.tsx',
  lessonEn: 'app/(site)/learn/[...path]/page.tsx',
  lessonHi: 'app/(site)/hi/learn/[...path]/page.tsx',
  master: 'components/learning/master-lesson-page.tsx',
  renderer: 'components/learning/lesson-blocks-renderer.tsx',
  reader: 'components/learning/lesson-reader-client.tsx',
  complete: 'components/learning/lesson-complete.tsx',
  qc: 'components/learning/lesson-quick-check.tsx',
  actions: 'app/(site)/learn/actions.tsx',
};
const MERGER = /^(?:@\/components\/ui\/(?:pill-button|cn)|@\/lib\/utils|tailwind-merge|clsx)$/;
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** value imports of a source (type-only imports left out) */
const valueImports = (s) =>
  [...code(s).matchAll(/(?:^|\n)\s*(import|export)\s+([^;]*?)\s+from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g)]
    .filter((m) => m[4] || !/^type\s/.test(m[2]))
    .map((m) => m[3] || m[4]);

// -------------------------------------------------------------- import graph (source; over = in-memory edits)
function resolve(fromRel, spec) {
  let base = null;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = path.relative(ROOT, path.resolve(ROOT, path.dirname(fromRel), spec)).split(path.sep).join('/');
  if (base === null) return null;
  return ['', '.tsx', '.ts', '/index.tsx', '/index.ts'].map((e) => base + e).find((c) => /\.(tsx?|jsx?)$/.test(c) && fs.existsSync(path.join(ROOT, c))) || null;
}
const isClient = (s) => /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(s);
/** walk from `entry`: server files (until a client boundary) and, per client boundary, everything it reaches */
function graph(entry, over = {}) {
  const src = (f) => (Object.prototype.hasOwnProperty.call(over, f) ? over[f] : read(f));
  const server = new Map();
  const client = new Map();
  const seen = new Set();
  const visit = (f, inClient) => {
    const key = `${inClient ? 'C' : 'S'}:${f}`;
    if (seen.has(key)) return;
    seen.add(key);
    const s = src(f);
    const c = inClient || isClient(s);
    (c ? client : server).set(f, s);
    for (const spec of valueImports(s)) {
      const r = resolve(f, spec);
      if (r) visit(r, c);
    }
  };
  visit(entry, false);
  return { server, client };
}

// -------------------------------------------------------------- RH-1
function pillClassesFn() {
  return loadTs(F.pill).pillClasses;
}
function checkE1(o = {}) {
  const add = o.add ?? read(F.add);
  const filter = o.filter ?? read(F.filter);
  const home = code(o.home ?? read(F.home));
  for (const [f, s] of [[F.add, add], [F.filter, filter]]) {
    assert(isClient(s), `${f}: not a client component any more`);
    const bad = valueImports(s).filter((i) => MERGER.test(i));
    assert(bad.length === 0, `${f} imports the class merger again (${bad.join(', ')}): tailwind-merge returns to the exam page's browser JS`);
  }
  assert(/const ADD_EXAM_CLASS = pillClasses\(\{ variant: "primary" \}\);/.test(home), 'exam-home: the add button class is not pillClasses({ variant: "primary" })');
  assert(/const MEDIUM_OPTION_CLASS = \{ on: pillClasses\(\{ variant: "outline", className: "bg-primary-50" \}\), off: pillClasses\(\{ variant: "outline" \}\) \};/.test(home), 'exam-home: the filter option classes are not the outline pill (pressed: + bg-primary-50)');
  assert(/<AddExamButton examId=\{examId\} label=\{cta\.label\} className=\{ADD_EXAM_CLASS\} \/>/.test(home), 'exam-home: AddExamButton without the server-resolved class');
  assert(/<MockMediumFilter initial=[^\n]*? optionClass=\{MEDIUM_OPTION_CLASS\} \/>/.test(home), 'exam-home: MockMediumFilter without the server-resolved option classes');

  // rendered: the same markup the pill components draw
  const pc = pillClassesFn();
  const P = loadTs(F.pill);
  const stubs = { 'next/navigation': { useRouter: () => ({ refresh() {} }) }, '@/app/(site)/mock-tests/actions': { addUserExamGoalAction: async () => ({ success: true }) } };
  const A = loadTs(F.add, add, stubs);
  const out = render(h(A.AddExamButton, { examId: 'e1', label: 'Add to my exams', className: pc({ variant: 'primary' }) }));
  const want = render(h(P.PillButton, { variant: 'primary', disabled: false, 'aria-busy': false }, 'Add to my exams'));
  assert(out.includes(want), `AddExamButton's button ≠ the PillButton primary:\n  got  ${out.slice(0, 400)}\n  want ${want}`);
  const M = loadTs(F.filter, filter, { '@/lib/mocks/medium': loadTs('lib/mocks/medium.ts') });
  const optionClass = { on: pc({ variant: 'outline', className: 'bg-primary-50' }), off: pc({ variant: 'outline' }) };
  const fo = render(h(M.MockMediumFilter, { initial: 'en', labels: { legend: 'Medium', all: 'All', en: 'English medium', hi: 'Hindi medium' }, cards: [], optionClass }));
  const classes = [...fo.matchAll(/<button [^>]*aria-pressed="(true|false)"[^>]*class="([^"]*)"/g)].map((m) => [m[1], m[2]]);
  assert(classes.length === 3, `filter: ${classes.length} option buttons rendered`);
  for (const [pressed, cls] of classes) {
    const expect = pc({ variant: 'outline', className: pressed === 'true' ? 'bg-primary-50' : undefined });
    assert(cls === expect, `filter option (pressed ${pressed}) class "${cls}" ≠ the outline pill "${expect}"`);
  }
  return 'no class merger in the 2 islands; classes from pillClasses on the server; add button = PillButton primary; 3 options = outline pills';
}
R.test('RH-1 E1: the exam page islands get their pill classes from the server (same markup)', () => checkE1());

// -------------------------------------------------------------- RH-2
function checkExamClientGraph(over = {}) {
  const { client } = graph(F.examPage, over);
  const bad = [];
  for (const [f, s] of client) for (const i of valueImports(s)) if (MERGER.test(i)) bad.push(`${f} → ${i}`);
  assert(client.size >= 3, `only ${client.size} client modules found under /exams/[slug] (graph broken?)`);
  assert(bad.length === 0, `the class merger is back in the exam page's browser JS: ${bad.join('; ')}`);
  return `${client.size} client modules under /exams/[slug], none reaches tailwind-merge / clsx / cn`;
}
R.test('RH-2 /exams/[slug]: no client module reaches the class merger', () => checkExamClientGraph());

// -------------------------------------------------------------- RH-3
function checkLessonServerIcons(over = {}) {
  const bad = [];
  let n = 0;
  for (const entry of [F.lessonEn, F.lessonHi]) {
    const { server } = graph(entry, over);
    n = Math.max(n, server.size);
    for (const [f, s] of server) if (valueImports(s).some((i) => i === 'lucide-react' || i.startsWith('lucide-react/'))) bad.push(f);
  }
  assert(n > 10, `only ${n} server modules found under the lesson page (graph broken?)`);
  assert(bad.length === 0, `a server module of the lesson page imports lucide-react (ships Lucide's client Icon): ${[...new Set(bad)].join(', ')} — use @/components/icons/server-lucide`);
  return `${n} server modules of the lesson page: icons from server-lucide only`;
}
R.test('RH-3 L1: the lesson page\'s server modules draw icons with server-lucide (no lucide-react import)', () => checkLessonServerIcons());

// -------------------------------------------------------------- RH-4
function checkL2Wiring(o = {}) {
  const s = (k) => o[k] ?? read(F[k]);
  for (const k of ['reader', 'complete', 'qc']) {
    const imp = valueImports(s(k)).filter((i) => /\/actions$/.test(i) || /["']use server["']/.test(i));
    assert(imp.length === 0, `${F[k]}: imports a server action again (${imp.join(', ')}): the action glue returns to the lesson page's browser JS`);
  }
  const master = code(s('master'));
  assert(/import \{ answerQuickCheckAction, completeLessonAction, recordReadingAction \} from "@\/app\/\(site\)\/learn\/actions";/.test(master), 'master-lesson-page: the 3 actions are not imported on the server');
  assert(/<ReadingTracker [^>]*save=\{recordReadingAction\} \/>/.test(master), 'master-lesson-page: ReadingTracker without save={recordReadingAction}');
  assert(/<LessonComplete [^>]*completeAction=\{completeLessonAction\}/.test(master), 'master-lesson-page: LessonComplete without completeAction={completeLessonAction}');
  assert(/check=\{\{ documentId: lessonId, language: page\.shown \?\? "en", answered: page\.answered, answer: answerQuickCheckAction \}\}/.test(master), 'master-lesson-page: the quick-check context without answer: answerQuickCheckAction');
  assert(/answer=\{check\.answer\}/.test(code(s('renderer'))), 'renderer: LessonQuickCheck without answer={check.answer}');
  assert(/void save\(\{ documentId, language, blockId: ids\[furthest\] \}\)/.test(s('reader')) && /await completeAction\(\{ documentId, language, pagePath \}\)/.test(s('complete')) && /await answer\(\{ documentId, language, blockId: id, optionId \}\)/.test(s('qc')), 'an island does not call the action it was given');
  return '3 islands without action imports; the page passes save / completeAction / answer; the renderer hands answer on';
}
R.test('RH-4 L2: the lesson islands receive their server actions as props', () => checkL2Wiring());

// -------------------------------------------------------------- RH-5
/** the body of `export async function <name>(…) {…}` (brace matching) */
function body(src, name) {
  const i = src.indexOf(`export async function ${name}(`);
  assert(i >= 0, `${name}: not found in ${F.actions}`);
  // the parameters hold braces ({ documentId: string; … }); the return types (Promise<XResult>) do not
  const ret = src.indexOf('): Promise<', i);
  assert(ret > i, `${name}: no "): Promise<" return type`);
  const j = src.indexOf('{', ret);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) return src.slice(j, k + 1);
  }
  throw new Error(`${name}: body not closed`);
}
/** each pattern must be found in the body, in this order */
function ordered(b, name, steps) {
  let at = 0;
  for (const [what, re] of steps) {
    const m = re.exec(b.slice(at));
    assert(m, `${name}: ${what} missing, or no longer before what follows it`);
    at += m.index + m[0].length;
  }
}
function checkActionGuards(src = read(F.actions)) {
  assert(/^"use server";/.test(src), `${F.actions}: not a "use server" module`);
  const s = code(src);
  ordered(body(s, 'recordReadingAction'), 'recordReadingAction', [
    ['input validation (document id, language, block id)', /if \(!ID_RX\.test\(String\(input\?\.documentId\)\) \|\| !language \|\| !BLOCK_RX\.test\(String\(input\?\.blockId\)\)\) return \{ ok: false \};/],
    ['the session client', /const supabase = await createServerSupabaseClient\(\);/],
    ['the session read', /const session = await getSessionState\(supabase\);/],
    ['signed-in only', /if \(session\.state !== "user"\) return \{ ok: false \};/],
    ['the RPC (auth.uid() in the database)', /supabase\.rpc\("fn_lesson_progress_save"/],
  ]);
  ordered(body(s, 'completeLessonAction'), 'completeLessonAction', [
    ['input validation (document id, language)', /if \(!ID_RX\.test\(String\(input\?\.documentId\)\) \|\| !language\) return \{ ok: false, code: "INVALID" \};/],
    ['the session client', /const supabase = await createServerSupabaseClient\(\);/],
    ['the session read', /const session = await getSessionState\(supabase\);/],
    ['signed-in only', /if \(session\.state !== "user"\) return \{ ok: false, code: "NOT_SIGNED_IN" \};/],
    ['the RPC (the database decides the completion)', /supabase\.rpc\("fn_lesson_complete"/],
  ]);
  ordered(body(s, 'answerQuickCheckAction'), 'answerQuickCheckAction', [
    ['input validation (document, language, block, option)', /if \(!ID_RX\.test\(String\(input\?\.documentId\)\) \|\| !language \|\| !BLOCK_RX\.test\(String\(input\?\.blockId\)\) \|\| !BLOCK_RX\.test\(String\(input\?\.optionId\)\)\) return \{ ok: false, code: "INVALID" \};/],
    ['the session client', /const supabase = await createServerSupabaseClient\(\);/],
    ['the session read', /const session = await getSessionState\(supabase\);/],
    ['the signed-in branch', /if \(session\.state === "user"\) \{/],
    ['the signed-in RPC (checks and records in the database)', /supabase\.rpc\("fn_lesson_quick_check_answer"/],
    ['an unread session refused', /if \(session\.state !== "none"\) return \{ ok: false, code: "FAILED" \};/],
    ['the access policy for visitors', /if \(!\(await canAccess\("LESSON", input\.documentId\)\)\) return \{ ok: false, code: "LOCKED" \};/],
    ['the published answer key, only after the policy', /await publishedQuickCheck\(input\.documentId, language, input\.blockId\)/],
  ]);
  return '3 actions: validation → session read → signed-in check (quick check: → access policy) → RPC / answer key, inside each body';
}
R.test('RH-5 every passed action checks input, session and access inside its own body (owner condition)', () => checkActionGuards());

// -------------------------------------------------------------- RH-7
const SERVER_LUCIDE = 'components/icons/server-lucide.ts';
function sourceFiles(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) sourceFiles(rel, out); }
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}
function checkNoClientServerLucide(over = {}) {
  const src = (f) => (Object.prototype.hasOwnProperty.call(over, f) ? over[f] : read(f));
  const entries = ['app', 'components', 'lib'].flatMap((d) => sourceFiles(d)).filter((f) => isClient(src(f)));
  const from = new Map(); // module reached inside a client boundary → the module that imported it
  const stack = entries.map((f) => [f, null]);
  while (stack.length) {
    const [f, parent] = stack.pop();
    if (from.has(f)) continue;
    from.set(f, parent);
    for (const spec of valueImports(src(f))) {
      const r = resolve(f, spec);
      if (r && !from.has(r)) stack.push([r, f]);
    }
  }
  assert(entries.length > 50, `only ${entries.length} client modules found (scan broken?)`);
  if (from.has(SERVER_LUCIDE)) {
    const chain = [];
    for (let f = SERVER_LUCIDE; f; f = from.get(f)) chain.unshift(f);
    assert(false, `a client module reaches server-lucide (it would ship in the browser, bigger than lucide-react): ${chain.join(' → ')}`);
  }
  return `${entries.length} client modules, ${from.size} modules inside client boundaries: none reaches server-lucide`;
}
R.test('RH-7 no client module reaches the server Lucide file (shared components keep lucide-react)', () => checkNoClientServerLucide());

// -------------------------------------------------------------- RH-6
const A = read(F.actions);
R.test('RH-6 negative controls: each broken variant is caught', () =>
  controls([
    ['add button imports PillButton again', () => checkE1({ add: mut(read(F.add), 'import { EXAM_PAGE }', 'import { PillButton } from "@/components/ui/pill-button";\nimport { EXAM_PAGE }') })],
    ['filter calls pillClasses again', () => checkE1({ filter: mut(read(F.filter), 'import { matchesMedium', 'import { pillClasses } from "@/components/ui/pill-button";\nimport { matchesMedium') })],
    ['add button class not the primary pill', () => checkE1({ home: mut(read(F.home), 'const ADD_EXAM_CLASS = pillClasses({ variant: "primary" });', 'const ADD_EXAM_CLASS = pillClasses({ variant: "outline" });') })],
    ['pressed option without bg-primary-50', () => checkE1({ home: mut(read(F.home), 'on: pillClasses({ variant: "outline", className: "bg-primary-50" })', 'on: pillClasses({ variant: "outline" })') })],
    ['add button drops its class', () => checkE1({ add: mut(read(F.add), 'className={className}', 'className="px-6"') })],
    ['filter ignores the pressed class', () => checkE1({ filter: mut(read(F.filter), 'className={value === v ? optionClass.on : optionClass.off}', 'className={optionClass.off}') })],
    ['a client helper pulls clsx in', () => checkExamClientGraph({ [F.filter]: mut(read(F.filter), 'import { matchesMedium', 'import { clsx } from "clsx";\nimport { matchesMedium') })],
    ['lesson status icon back on lucide-react', () => checkLessonServerIcons({ 'components/learning/lesson-status.tsx': mut(read('components/learning/lesson-status.tsx'), 'from "@/components/icons/server-lucide";', 'from "lucide-react";') })],
    ['lesson page takes the status icon from course-ui again', () => checkLessonServerIcons({ [F.master]: mut(read(F.master), 'from "@/components/learning/lesson-status";', 'from "@/components/learning/course-ui";') })],
    ['shared badge on server-lucide (client pages reach it)', () => checkNoClientServerLucide({ 'components/ui/badge.tsx': mut(read('components/ui/badge.tsx'), 'import { Lock } from "lucide-react";', 'import { Lock } from "@/components/icons/server-lucide";') })],
    ['a client island imports server-lucide', () => checkNoClientServerLucide({ [F.qc]: mut(read(F.qc), 'import type { QuickCheckResult }', 'import { Check } from "@/components/icons/server-lucide";\nimport type { QuickCheckResult }') })],
    ['quick check imports its action again', () => checkL2Wiring({ qc: mut(read(F.qc), 'import type { QuickCheckResult } from "@/app/(site)/learn/actions";', 'import { answerQuickCheckAction, type QuickCheckResult } from "@/app/(site)/learn/actions";') })],
    ['tracker imports its action again', () => checkL2Wiring({ reader: mut(read(F.reader), 'import type { ReadingResult } from "@/app/(site)/learn/actions";', 'import { recordReadingAction, type ReadingResult } from "@/app/(site)/learn/actions";') })],
    ['page stops passing the completion action', () => checkL2Wiring({ master: mut(read(F.master), ' completeAction={completeLessonAction}', '') })],
    ['reading save without the session check', () => checkActionGuards(mut(A, '  if (session.state !== "user") return { ok: false };\n  const { error } = await supabase.rpc("fn_lesson_progress_save"', '  const { error } = await supabase.rpc("fn_lesson_progress_save"'))],
    ['reading save without input validation', () => checkActionGuards(mut(A, 'if (!ID_RX.test(String(input?.documentId)) || !language || !BLOCK_RX.test(String(input?.blockId))) return { ok: false };', 'if (!language) return { ok: false };'))],
    ['completion without the signed-in check', () => checkActionGuards(mut(A, '  if (session.state !== "user") return { ok: false, code: "NOT_SIGNED_IN" };\n', ''))],
    ['completion check moved after the RPC', () => checkActionGuards(mut(mut(A, '  if (session.state !== "user") return { ok: false, code: "NOT_SIGNED_IN" };\n', ''), '  if (error) return { ok: false, code: "FAILED" };\n  const r = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;', '  if (session.state !== "user") return { ok: false, code: "NOT_SIGNED_IN" };\n  if (error) return { ok: false, code: "FAILED" };\n  const r = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;'))],
    ['quick check without the access policy', () => checkActionGuards(mut(A, '  if (!(await canAccess("LESSON", input.documentId))) return { ok: false, code: "LOCKED" };\n', ''))],
    ['quick check answer key before the policy', () => checkActionGuards(mut(mut(A, '  if (!(await canAccess("LESSON", input.documentId))) return { ok: false, code: "LOCKED" };\n', ''), '  const option = block?.options.find((o) => o.id === input.optionId);\n', '  const option = block?.options.find((o) => o.id === input.optionId);\n  if (!(await canAccess("LESSON", input.documentId))) return { ok: false, code: "LOCKED" };\n'))],
    ['quick check treats an unread session as a visitor', () => checkActionGuards(mut(A, '  if (session.state !== "none") return { ok: false, code: "FAILED" };\n', ''))],
    ['actions file no longer "use server"', () => checkActionGuards(A.replace(/^"use server";\n/, ''))],
  ])
);

R.done('ROUTE-HEADROOM-1');
