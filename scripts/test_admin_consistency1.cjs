#!/usr/bin/env node
/**
 * ADMIN-CONSISTENCY-1 (owner, 15 Dec 2026; mockup #159) — offline gate: every admin page follows ONE pattern, the
 * /admin/syllabus page, and the shared parts in components/admin/studio/studio-page.tsx ARE that pattern. No network,
 * no DB. Every rule runs on the real source AND on a broken copy (negative control: the rule must FAIL on it).
 *
 *   C-01 header: an admin page's h1 comes only from StudioPageHeader — no "<h1" in components/admin/** or
 *        app/(site)/admin/** outside the documented allow-list (H1_ALLOW: article previews that show the student-facing
 *        headline); every in-scope admin page renders StudioPageHeader somewhere in its import closure (a redirect-only
 *        page and the documented exceptions excepted). The /admin/mfa page uses the shared AUTH heading
 *        (components/auth — outside this scan) and the embedded student reader lives in components/exams (also outside).
 *   C-02 tiles: big-number classes (tabular-nums + a large / heavy size) only in studio-page.tsx; the count tile has no
 *        coloured dot and StudioStat has no `tone`.
 *   C-03 sentence case: no `uppercase` class (in a class-like string) and no ALL-CAPS label text in the admin.
 *   C-04 exam choice: no plain <select> for an exam outside the shared picker — ONE documented exception: the old intake
 *        wizard (components/admin/syllabus/intake-wizard.tsx, owner answer 3; ADMIN-UX-5 P-07 keeps the picker out of it).
 *   C-05 one primary per header: every <StudioPageHeader …/> holds at most one primary-styled action.
 *   C-06 the shared parts render the standard (SSR): header = h1 text-h1 semibold + body-sm slate line, the picker and
 *        the actions on the right in the same <header>, picker first; a selected filter tile = cl-blue-tint + 1 px
 *        cl-blue border, number in normal ink, aria-pressed; the number on top, the label below; field label in the
 *        picker's sentence-case label style; no "uppercase" anywhere in the rendered HTML.
 *
 * RATCHET (owner answer 1 + the exam-wizard note): pages out of this lane keep their old markup for now, with per-file
 * counts that may only go DOWN (each is fixed when its feature is built). A file not on the list must be clean.
 *
 * Run: node scripts/test_admin_consistency1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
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
function fires(fn, what) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`negative control did not fire: ${what}`);
}

// ─────────────────────────────────────────────────────────────── scope
const SHARED = 'components/admin/studio/studio-page.tsx';
const PICKER = 'components/admin/exam-picker/exam-picker.tsx';
function walk(d, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(e.name) && !/\.(test|fixture)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const FILES = [...walk('components/admin'), ...walk('app/(site)/admin'), ...walk('app/(site)/(admin-auth)/admin')].sort();

/** C-01 allow-list: an h1 that is NOT a page title (documented) */
const H1_ALLOW = {
  'components/admin/current-affairs/current-affairs-preview-modal.tsx': 'article preview: the student-facing headline',
  'components/admin/current-affairs/current-affairs-review-workbench.tsx': 'article preview in the review workbench: the student-facing headline',
};

/**
 * RATCHET — out of this lane (owner answer 1: "Coming later" pages + Payments / Premium; and the exam wizard files,
 * "removed by ADMIN-UX-17"). Counts may only go down: { h1, upper, tiles }.
 */
const RATCHET = {
  // "Coming later" — fixed when each feature is built
  'app/(site)/admin/achievements/page.tsx': { h1: 1, upper: 2, tiles: 0, note: 'Coming later: Achievements' },
  'app/(site)/admin/live-tests/[id]/intelligence/event-intelligence-client.tsx': { h1: 1, upper: 4, tiles: 0, note: 'Coming later: Live tests' },
  'app/(site)/admin/live-tests/intelligence/macro-intelligence-client.tsx': { h1: 1, upper: 5, tiles: 0, note: 'Coming later: Live tests' },
  'components/admin/adaptive/adaptive-analytics-view.tsx': { h1: 0, upper: 17, tiles: 0, note: 'Coming later: Adaptive' },
  'components/admin/adaptive/admin-adaptive-manager.tsx': { h1: 1, upper: 22, tiles: 0, note: 'Coming later: Adaptive' },
  'components/admin/admin-institutes-manager.tsx': { h1: 1, upper: 2, tiles: 0, note: 'Coming later: Institutes' },
  'components/admin/feature-disabled-panel.tsx': { h1: 1, upper: 0, tiles: 0, note: 'Coming later: the "feature is off" panel of the flagged pages' },
  'components/admin/gamification-management-view.tsx': { h1: 1, upper: 5, tiles: 0, note: 'Coming later: Coins' },
  'components/admin/live-tests/admin-live-test-results-manager.tsx': { h1: 1, upper: 2, tiles: 0, note: 'Coming later: Live tests' },
  'components/admin/live-tests/admin-live-tests-manager.tsx': { h1: 1, upper: 0, tiles: 0, note: 'Coming later: Live tests' },
  'components/admin/rewards/redemption-detail-modal.tsx': { h1: 0, upper: 4, tiles: 0, note: 'Coming later: Rewards store' },
  'components/admin/rewards/reward-editor-modal.tsx': { h1: 0, upper: 8, tiles: 0, note: 'Coming later: Rewards store' },
  'components/admin/rewards/rewards-studio-view.tsx': { h1: 1, upper: 13, tiles: 0, note: 'Coming later: Rewards store' },
  // Payments / Premium (flag PAYMENTS) — fixed when payments are built
  'components/admin/admin-billing-manager.tsx': { h1: 1, upper: 0, tiles: 0, note: 'Payments' },
  'components/admin/premium/admin-premium-manager.tsx': { h1: 1, upper: 12, tiles: 0, note: 'Premium' },
  // the exam wizard (/admin/exams/onboarding) — removed by ADMIN-UX-17
  'components/admin/exam-onboarding/exam-danger-zone.tsx': { h1: 0, upper: 5, tiles: 0, note: 'removed by ADMIN-UX-17' },
  'components/admin/exam-onboarding/steps/step2-cycles.tsx': { h1: 0, upper: 1, tiles: 0, note: 'removed by ADMIN-UX-17' },
  'components/admin/exam-onboarding/steps/step3-posts.tsx': { h1: 0, upper: 1, tiles: 0, note: 'removed by ADMIN-UX-17' },
  'components/admin/exam-onboarding/steps/step5-knowledge.tsx': { h1: 0, upper: 1, tiles: 0, note: 'removed by ADMIN-UX-17' },
  'components/admin/exam-onboarding/steps/step6-readiness.tsx': { h1: 0, upper: 1, tiles: 0, note: 'removed by ADMIN-UX-17' },
};
/** pages that need no StudioPageHeader (C-01b): redirect-only, or out of this lane (documented) */
const PAGE_EXEMPT = {
  '/admin/exams/[id]': 'redirect only',
  '/admin/exams/ai-onboarding': 'redirect only',
  '/admin/exams/knowledge': 'redirect only',
  '/admin/lessons/legacy': 'redirect only',
  '/admin/mfa': 'the shared auth screen (AuthHeading, student UI)',
  '/admin/exams/onboarding': 'the exam wizard — removed by ADMIN-UX-17',
  '/admin/achievements': 'Coming later',
  '/admin/adaptive': 'Coming later',
  '/admin/gamification': 'Coming later',
  '/admin/institutes': 'Coming later',
  '/admin/rewards': 'Coming later',
  '/admin/live-tests': 'Coming later',
  '/admin/live-tests/intelligence': 'Coming later',
  '/admin/live-tests/[id]/intelligence': 'Coming later',
  '/admin/live-tests/[id]/results': 'Coming later',
  '/admin/payments': 'Payments',
  '/admin/payments/premium': 'Premium',
};

// ─────────────────────────────────────────────────────────────── counters
/** words that are written in capitals anyway (an ALL-CAPS phrase made only of these is not a shouted label) */
const ACRONYMS = new Set(['HTTPS', 'HTTP', 'URL', 'CSV', 'JSON', 'PDF', 'PYQ', 'SSC', 'CGL', 'CHSL', 'MTS', 'GD', 'IST', 'API', 'AI', 'ID', 'OTP', 'MFA', 'UPSC', 'IBPS', 'RRB', 'NTPC', 'PO', 'UPI', 'GST', 'INR']);
/** a class-like string literal ("…", '…', `…`) holding the token `uppercase` */
const UPPER_RE = /(["'`])((?:(?!\1)[^\n])*)\1/g;
function countUpper(src) {
  let n = 0;
  for (const m of stripComments(src).matchAll(UPPER_RE)) {
    const body = m[2];
    if (/(^|\s)uppercase(\s|$)/.test(body) && /(^|\s)(text-|font-|px-|py-|block|flex|inline|ml-|mb-|mt-|bg-|rounded)/.test(body)) n++;
  }
  // ALL-CAPS label text: label="FIRST FIVE" / >FIRST 5 ROWS< (two or more all-caps words; acronyms alone are fine)
  for (const m of stripComments(src).matchAll(/label="([A-Z]{2,}(?: [A-Z0-9]{2,})+)"|>\s*([A-Z]{3,}(?: [A-Z0-9]{2,})+)\s*</g)) {
    const words = (m[1] || m[2]).split(/\s+/);
    if (words.some((w) => !ACRONYMS.has(w) && !/^\d+$/.test(w))) n++;
  }
  return n;
}
const countH1 = (src) => (stripComments(src).match(/<h1\b/g) || []).length;
/** a big number: tabular-nums together with a large or heavy size, in one class-like string */
function countTiles(src) {
  let n = 0;
  for (const m of stripComments(src).matchAll(UPPER_RE)) {
    const b = m[2];
    if (/(^|\s)tabular-nums(\s|$)/.test(b) && /(^|\s)(text-\[(1[89]|[2-9]\d)px\]|text-h1|text-h2|text-(2|3|4|5)xl|font-extrabold|font-black)(\s|$)/.test(b)) n++;
  }
  return n;
}

function ruleCounts(get) {
  const bad = [];
  for (const f of FILES) {
    const src = get(f);
    const c = { h1: countH1(src), upper: countUpper(src), tiles: f === SHARED ? 0 : countTiles(src) };
    const pin = RATCHET[f];
    const allowH1 = H1_ALLOW[f] ? c.h1 : 0;
    for (const k of ['h1', 'upper', 'tiles']) {
      const limit = pin ? pin[k] : k === 'h1' ? allowH1 : 0;
      if (c[k] > limit) bad.push(`${f}: ${k} ${c[k]} > ${limit}${pin ? ' (ratchet — may only go down)' : ''}`);
    }
  }
  assert(!bad.length, bad.join('\n        '));
  return bad;
}

// ─────────────────────────────────────────────────────────────── C-01
test('C-01a no page-local <h1> in the admin: the title comes from StudioPageHeader (allow-list + ratchet documented)', () => {
  const rule = (get) => {
    const bad = [];
    for (const f of FILES) {
      if (f === SHARED || H1_ALLOW[f]) continue;
      const n = countH1(get(f));
      const limit = RATCHET[f] ? RATCHET[f].h1 : 0;
      if (n > limit) bad.push(`${f}: ${n} <h1> (limit ${limit})`);
    }
    assert(!bad.length, bad.join('\n        '));
    const shared = stripComments(get(SHARED));
    assert(/const Heading = level === 2 \? "h2" : "h1";/.test(shared), 'StudioPageHeader no longer renders the h1');
  };
  rule(read);
  fires(() => rule((f) => (f === 'components/admin/admin-users-manager.tsx' ? read(f).replace('<StudioPageHeader title="Students"', '<h1 className="text-h1">Students</h1><StudioPageHeader title="Students"') : read(f))), 'a page-local h1 added');
  fires(() => rule((f) => (f === 'components/admin/rewards/rewards-studio-view.tsx' ? `${read(f)}\nconst X = () => <h1>more</h1>;\n` : read(f))), 'a ratcheted file grew an h1');
  return `${FILES.length} files; allow-list ${Object.keys(H1_ALLOW).length}; ratchet ${Object.keys(RATCHET).length} files`;
});

/** the local import closure of a page (app/ and components/, not components/ui) */
function closure(entry, get) {
  const seen = new Set();
  const stack = [entry];
  const resolve = (from, spec) => {
    let base;
    if (spec.startsWith('@/')) base = spec.slice(2);
    else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    else return null;
    for (const c of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) if (fs.existsSync(path.join(ROOT, c)) && fs.statSync(path.join(ROOT, c)).isFile()) return c;
    return null;
  };
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (f === SHARED) continue;
    for (const m of get(f).matchAll(/(?:import|export)[^"'`;]*?from\s+["']([^"']+)["']/g)) {
      const r = resolve(f, m[1]);
      if (r && ((r.startsWith('components/') && !r.startsWith('components/ui/')) || r.startsWith('app/')) && !/\/page\.tsx$/.test(r)) stack.push(r);
    }
  }
  return [...seen];
}
const PAGES = FILES.filter((f) => /\/page\.tsx$/.test(f)).map((f) => ({ file: f, route: '/' + f.replace(/^app\/\(site\)\/(\(admin-auth\)\/)?/, '').replace(/\/page\.tsx$/, '') }));

test('C-01b every in-scope admin page renders StudioPageHeader (redirect-only / out-of-lane pages documented)', () => {
  const rule = (get) => {
    const bad = [];
    for (const p of PAGES) {
      if (PAGE_EXEMPT[p.route]) continue;
      const has = closure(p.file, get).some((f) => f !== SHARED && /<StudioPageHeader\b/.test(stripComments(get(f))));
      if (!has) bad.push(`${p.route} (${p.file})`);
    }
    assert(!bad.length, `no StudioPageHeader: ${bad.join(', ')}`);
    for (const r of Object.keys(PAGE_EXEMPT)) assert(PAGES.some((p) => p.route === r), `PAGE_EXEMPT names a route that no longer exists: ${r} (remove it)`);
  };
  rule(read);
  fires(() => rule((f) => (f === 'components/admin/admin-users-manager.tsx' ? read(f).replace(/<StudioPageHeader\b/g, '<header') : read(f))), 'Students lost the shared header');
  return `${PAGES.length - Object.keys(PAGE_EXEMPT).length} pages checked, ${Object.keys(PAGE_EXEMPT).length} exempt`;
});

// ─────────────────────────────────────────────────────────────── C-02
test('C-02 count tiles: big-number classes only in studio-page.tsx; no coloured dot; StudioStat has no tone', () => {
  const rule = (get) => {
    const bad = [];
    for (const f of FILES) {
      if (f === SHARED) continue;
      const n = countTiles(get(f));
      const limit = RATCHET[f] ? RATCHET[f].tiles : 0;
      if (n > limit) bad.push(`${f}: ${n} big-number class string(s)`);
    }
    assert(!bad.length, bad.join('\n        '));
    const s = stripComments(get(SHARED));
    const iface = s.slice(s.indexOf('export interface StudioStat'), s.indexOf('}', s.indexOf('export interface StudioStat')));
    assert(!/\btone\b/.test(iface), 'StudioStat has a tone (coloured dot)');
    assert(!/rounded-full/.test(s.slice(s.indexOf('export function StudioStatStrip'), s.indexOf('export function StudioPanel'))), 'the stat strip draws a dot');
    assert(/export const tileNumberClass = "font-heading text-h2 font-light tabular-nums text-cl-charcoal";/.test(s), 'the tile number is the Syllabus number');
    assert(/export const tileLabelClass = "text-body-sm text-cl-slate";/.test(s), 'the tile label is the Syllabus label');
  };
  rule(read);
  fires(() => rule((f) => (f === 'components/admin/lessons/lesson-list.tsx' ? `${read(f)}\nconst T = <span className="text-[24px] font-extrabold leading-none tabular-nums text-fg">1</span>;\n` : read(f))), 'a page-local big-number tile');
  fires(() => rule((f) => (f === SHARED ? read(f).replace('  value: number | null;\n  /** the stat filters', '  value: number | null;\n  tone?: "blue";\n  /** the stat filters') : read(f))), 'tone back on StudioStat');
  return 'tiles via CountTiles / StudioStatStrip / tileClass only';
});

// ─────────────────────────────────────────────────────────────── C-03
test('C-03 sentence case: no uppercase class / ALL-CAPS label in the admin (ratchet: may only go down)', () => {
  const rule = (get) => {
    const bad = [];
    for (const f of FILES) {
      const n = countUpper(get(f));
      const limit = RATCHET[f] ? RATCHET[f].upper : 0;
      if (n > limit) bad.push(`${f}: ${n} (limit ${limit})`);
    }
    assert(!bad.length, bad.join('\n        '));
  };
  rule(read);
  fires(() => rule((f) => (f === SHARED ? read(f).replace('export const studioLabel = "text-caption font-medium text-cl-slate";', 'export const studioLabel = "text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500";') : read(f))), 'StudioField eyebrow back to uppercase');
  fires(() => rule((f) => (f === 'components/admin/questions/review-queue.tsx' ? `${read(f)}\nconst E = <caption>FIRST FIVE ROWS</caption>;\n` : read(f))), 'an ALL-CAPS label');
  fires(() => rule((f) => (f === 'components/admin/premium/admin-premium-manager.tsx' ? `${read(f)}\nconst U = "text-xs uppercase";\n` : read(f))), 'a ratcheted file grew an uppercase');
  const total = FILES.reduce((a, f) => a + countUpper(read(f)), 0);
  const pinned = Object.values(RATCHET).reduce((a, p) => a + p.upper, 0);
  return `${total} left, all in the ratchet (pinned ${pinned})`;
});

// ─────────────────────────────────────────────────────────────── C-04
const C04_EXCEPTION = { file: 'components/admin/syllabus/intake-wizard.tsx', count: 1, why: 'the old intake wizard (owner answer 3; ADMIN-UX-5 P-07 keeps the picker out of it)' };
function examSelects(src) {
  const s = stripComments(src);
  const out = [];
  for (const m of s.matchAll(/<select\b([^>]*)>/g)) {
    const attrs = m[1];
    const before = s.slice(Math.max(0, m.index - 260), m.index);
    const ids = [...attrs.matchAll(/\b(?:id|name)="([^"]+)"/g)].map((x) => x[1]);
    const byId = ids.some((v) => /(^|[-_])exam(s)?$|(^|[-_])exam[-_]?id$|^examId$/i.test(v));
    const label = before.match(/label="([^"]+)"[^<]*$|<label\b[^>]*>\s*([^<{]+?)\s*$/);
    const byLabel = label && /^(source )?exams?$/i.test((label[1] || label[2] || '').trim());
    if (byId || byLabel) out.push(attrs.trim().slice(0, 60));
  }
  return out;
}
test('C-04 exam choice only via the shared exam picker (one documented exception: the old intake wizard)', () => {
  const rule = (get) => {
    const bad = [];
    for (const f of FILES) {
      if (f === PICKER) continue;
      const n = examSelects(get(f)).length;
      const limit = f === C04_EXCEPTION.file ? C04_EXCEPTION.count : 0;
      if (n > limit) bad.push(`${f}: ${n} plain exam <select>`);
    }
    assert(!bad.length, bad.join('\n        '));
    assert(examSelects(get(C04_EXCEPTION.file)).length === C04_EXCEPTION.count, `the documented exception changed (${C04_EXCEPTION.file}) — update C04_EXCEPTION`);
  };
  rule(read);
  // the main-branch bulk importer control (before BULK-IMPORTER-2): StudioField "Exam" + a plain select
  fires(
    () => rule((f) => (f === 'components/admin/questions/type-question-form.tsx' ? `${read(f)}\nconst S = () => (<StudioField label="Exam" htmlFor="bi-category">\n  <select id="bi-category" value={c} onChange={x} className={studioControl}>\n  </select></StudioField>);\n` : read(f))),
    'a plain exam select (the old bulk importer)',
  );
  fires(() => rule((f) => (f === 'components/admin/lessons/coverage-matrix.tsx' ? `${read(f)}\nconst S2 = <select name="examId"></select>;\n` : read(f))), 'a select named examId');
  return `exception: ${C04_EXCEPTION.why}`;
});

// ─────────────────────────────────────────────────────────────── C-05
const PRIMARY_RE = /studioPrimaryAction|\bbtnPrimary\b|adm-btn-primary|variant="primary"/g;
/** headers whose primaries are mutually exclusive branches (one shows at a time, by state / role) — pinned counts */
const C05_BRANCHES = {
  'components/admin/syllabus/syllabus-editor.tsx': { count: 2, why: 'New draft from this (published) OR Publish… (admin, draft)' },
  'components/admin/knowledge/knowledge-document.tsx': { count: 5, why: 'one of Submit / Approve / Build preview / Publish / New revision, by the guide\'s stage' },
};
function headerBlocks(src) {
  const lines = stripComments(src).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)<StudioPageHeader\b/.exec(lines[i]);
    if (!m) continue;
    if (/\/>\s*$/.test(lines[i])) {
      out.push(lines[i]);
      continue;
    }
    let j = i + 1;
    while (j < lines.length && lines[j] !== `${m[1]}/>`) j++;
    out.push(lines.slice(i, j + 1).join('\n'));
  }
  return out;
}
test('C-05 one primary per header: every <StudioPageHeader …/> holds at most one primary action', () => {
  const rule = (get) => {
    const bad = [];
    let n = 0;
    for (const f of FILES) {
      for (const b of headerBlocks(get(f))) {
        n++;
        const p = (b.match(PRIMARY_RE) || []).length;
        const limit = C05_BRANCHES[f] ? C05_BRANCHES[f].count : 1;
        if (p > limit) bad.push(`${f}: ${p} primaries in one header (limit ${limit})`);
      }
    }
    assert(!bad.length, bad.join('\n        '));
    assert(n >= 30, `only ${n} headers found (parser broke?)`);
    return n;
  };
  const n = rule(read);
  fires(
    () => rule((f) => (f === 'components/admin/admin-mock-tests-manager.tsx' ? read(f).replace('        primary={\n          <button type="button" className={studioPrimaryAction}', '        actions={<button className={studioPrimaryAction}>Two</button>}\n        primary={\n          <button type="button" className={studioPrimaryAction}') : read(f))),
    'two primaries in the Mock tests header',
  );
  return `${n} headers`;
});

// ─────────────────────────────────────────────────────────────── C-06 (SSR)
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
function loadShared(src) {
  const file = path.join(ROOT, SHARED);
  const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (id === '@/components/ui/cn') return { cn: (...a) => a.flat(Infinity).filter(Boolean).join(' ') };
    if (id === 'next/link') return { __esModule: true, default: (p) => h('a', { href: p.href, className: p.className }, p.children) };
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
function ruleRender(src) {
  const S = loadShared(src);
  const hdr = renderToStaticMarkup(
    h(S.StudioPageHeader, {
      title: 'Question bank',
      description: 'Every question, by exam.',
      picker: h('div', { 'data-p': '' }, 'PICK'),
      actions: h('a', { href: '#' }, 'Quiet'),
      primary: h('button', { className: S.studioPrimaryAction }, 'Add questions'),
    }),
  );
  assert(/^<header class="flex flex-wrap items-end gap-4" data-studio-header="">/.test(hdr), `header row: ${hdr.slice(0, 120)}`);
  assert(/<h1 class="text-h1 font-semibold text-cl-charcoal">Question bank<\/h1>/.test(hdr), 'h1 = text-h1 semibold charcoal');
  assert(/<p class="mt-1 max-w-3xl text-body-sm text-cl-slate">Every question, by exam\.<\/p>/.test(hdr), 'one body-sm slate line');
  const iPick = hdr.indexOf('data-studio-picker');
  const iAct = hdr.indexOf('data-studio-actions');
  assert(iPick > hdr.indexOf('</h1>') && iAct > iPick && hdr.indexOf('</header>') > iAct, 'picker, then actions, on the right inside the same header');
  assert(hdr.indexOf('Quiet') < hdr.indexOf('Add questions'), 'quiet actions before the one primary');

  const strip = renderToStaticMarkup(
    h(S.StudioStatStrip, { label: 'Questions', onSelect() {}, stats: [{ key: 'a', label: 'Drafts', value: 1234, active: true }, { key: 'b', label: 'Published', value: null }] }),
  );
  assert(/data-studio-stats=""/.test(strip), 'data-studio-stats kept');
  const on = strip.match(/<button[^>]*aria-pressed="true"[^>]*>[\s\S]*?<\/button>/);
  assert(on && /border-cl-blue /.test(on[0]) && /bg-cl-blue-tint/.test(on[0]), 'selected tile: cl-blue-tint + cl-blue border');
  assert(/<span class="font-heading text-h2 font-light tabular-nums text-cl-charcoal">1,234<\/span><span class="text-body-sm text-cl-slate">Drafts<\/span>/.test(on[0]), 'number (normal ink) on top, label below');
  assert(/aria-pressed="false"/.test(strip) && /not available/.test(strip), 'unselected tile + not-available reading');
  assert(!/rounded-full/.test(strip), 'no dot');

  const tiles = renderToStaticMarkup(h(S.CountTiles, { label: 'In numbers', 'data-count-tiles': '', tiles: [{ key: 's', label: 'Subjects', value: 4, note: '+1 this week' }] }));
  assert(/<dl class="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="In numbers" data-count-tiles="">/.test(tiles), 'CountTiles dl');
  assert(/<dt class="text-body-sm text-cl-slate order-2">Subjects<\/dt><dd class="font-heading text-h2 font-light tabular-nums text-cl-charcoal order-1">4<\/dd><dd class="text-caption text-cl-slate order-3">\+1 this week<\/dd>/.test(tiles), 'label below the number, optional note');

  const field = renderToStaticMarkup(h(S.StudioField, { label: 'Section', htmlFor: 'x' }, h('select', { id: 'x' })));
  assert(/<label for="x" class="text-caption font-medium text-cl-slate">Section<\/label>/.test(field), 'field label = the picker label style');
  for (const [k, html] of Object.entries({ hdr, strip, tiles, field })) assert(!/uppercase/.test(html), `${k}: uppercase in the rendered HTML`);
}
test('C-06 the shared header / tile / field render the standard (SSR)', () => {
  const src = read(SHARED);
  ruleRender(src);
  fires(() => ruleRender(src.replace('<header className="flex flex-wrap items-end gap-4" data-studio-header="">', '<header className="flex flex-wrap items-start justify-between gap-3" data-studio-header="">')), 'header back to the old row');
  fires(() => ruleRender(src.replace('active ? "border-cl-blue bg-cl-blue-tint"', 'active ? "border-primary-700 bg-cl-white"')), 'selected tile without the tint');
  fires(() => ruleRender(src.replace('{picker && (', '{false && picker && (')), 'picker slot dropped');
  return 'header, strip (selected + n/a), CountTiles, StudioField';
});

// ─────────────────────────────────────────────────────────────── ratchet totals
test('RATCHET every pinned file exists and its counts are exact or lower (lower → tighten the pin)', () => {
  const notes = [];
  for (const [f, pin] of Object.entries(RATCHET)) {
    assert(fs.existsSync(path.join(ROOT, f)), `ratchet names a file that is gone: ${f} — remove the entry`);
    const src = read(f);
    const c = { h1: countH1(src), upper: countUpper(src), tiles: countTiles(src) };
    for (const k of ['h1', 'upper', 'tiles']) if (c[k] < pin[k]) notes.push(`${f} ${k} ${c[k]} < pin ${pin[k]}: lower the pin`);
  }
  ruleCounts(read);
  assert(!notes.length, notes.join('\n        '));
  return `${Object.keys(RATCHET).length} files pinned`;
});

console.log(`\nADMIN-CONSISTENCY-1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
