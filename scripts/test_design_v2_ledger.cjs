/**
 * DESIGN-V2-1 P0 — the Design System v2 drift ledger as a ratchet (decision #125: "the drift ledger becomes a ratchet:
 * each code phase may only lower the counts"). Offline; reads source files only. Spec: courage-library-docs
 * brand/DESIGN_SYSTEM.md §10 (M1–M12), §11 D8, §12.
 *
 * The counting rules reproduce the 11 Dec audit (origin/main 06d3c246): M1 988, M3 349, M4 1,645 vs 467, M5 189 vs 33,
 * M6 26 / 29, M8 112, M9 33, M10 203, M12 37 exactly; M2 1,419 (ledger 1,418), M7 16 (15), M11 7,978 (7,981).
 *
 *   L-0 coverage: enough student / admin .tsx files and stylesheets are scanned (a missing folder cannot pass the ratchet)
 *   L-1 self-test: the counters give the known answer on a fixed sample (a broken pattern cannot pass the ratchet)
 *   L-2 student ratchet: no M-count of the student side rises above docs/reports/ux/DESIGN_V2_LEDGER.json
 *   L-3 admin ratchet: the same for the admin (pinned to its current look in DESIGN-V2-1; ADMIN-PALETTE-V3 later)
 *   L-4 stylesheet ratchet: M6 distinct font sizes / radii and M7 timing combinations (all stylesheets)
 *   L-5 the student side has NO dead animation classes (animate-in / fade-in / zoom-in-N / slide-in-from-…): Tailwind 4
 *       here defines none of them, so they only pretend to animate
 *   L-6 motion tokens (D8): --dur-micro 120 · --dur-enter 200 · --dur-sheet 300 · --dur-story 600 ms, --ease-standard,
 *       --ease-out = Tailwind's default value (so no existing ease-out class changed)
 *   L-7 one global reduced-motion guard: Tailwind spin / ping / pulse / bounce stop and transitions finish at once
 *
 * Run:  node scripts/test_design_v2_ledger.cjs            (check)
 *       node scripts/test_design_v2_ledger.cjs --write    (record lower counts; refused if any count rose)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = path.join(ROOT, 'docs/reports/ux/DESIGN_V2_LEDGER.json');
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 3000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function walk(dir, rx) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p, rx);
    return rx.test(e.name) ? [p] : [];
  });
}

// ---------------------------------------------------------------- counters (one source for the gate and the self-test)
const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const RX = {
  M2: /(?<![\w-])text-\[\d*\.?\d+(?:px|rem|em)\]/g,
  M3: /(?<![\w-])font-(?:extrabold|black)(?![\w-])/g,
  M4default: /(?<![\w-])rounded-(?:sm|md|lg|xl|2xl|3xl)(?![\w-])/g,
  M4token: /(?<![\w-])rounded(?:-(?:t|b|l|r|s|e|tl|tr|bl|br))?-(?:badge|control|card|sheet|panel|hero)(?![\w-])/g,
  M5default: /(?<![\w-])shadow-(?:sm|md|lg|xl|2xl)(?![\w-])/g,
  M5token: /(?<![\w-])shadow-(?:e1|e2|e3|soft|glass)(?![\w-])/g,
  M8: /(?<![\w-])transition-all(?![\w-])/g,
  M9: /(?<![\w-])animate-in(?![\w-])/g,
  M11: new RegExp(`(?<![\\w-])(?:bg|text|border|ring|from|via|to)-(?:${PALETTE})-(?:50|[1-9]00|950)`, 'g'),
  M12: /(?<![\w-])dark:/g,
  deadAny: /(?<![\w-])(?:animate-in|animate-out|fade-in|fade-out|zoom-in-\d+|zoom-out-\d+|slide-in-from-[\w-]+|slide-out-to-[\w-]+)(?![\w-])/g,
};
const LEGACY = {
  button: /["']@\/components\/ui\/legacy\/button["']/,
  card: /["']@\/components\/ui\/legacy\/card["']/,
  badge: /["']@\/components\/ui\/legacy\/badge["']/,
};
const cnt = (s, rx) => (s.match(rx) || []).length;
function smallText(s) {
  let n = 0;
  for (const m of s.matchAll(/text-\[(\d*\.?\d+)px\]/g)) if (parseFloat(m[1]) < 12) n++;
  for (const m of s.matchAll(/text-\[(\d*\.?\d+)rem\]/g)) if (parseFloat(m[1]) < 0.75) n++;
  return n;
}
const METRICS = ['M1', 'M2', 'M3', 'M4default', 'M4token', 'M5default', 'M5token', 'M8', 'M9', 'M10', 'M11', 'M12'];
// counts that may only go DOWN (token uses M4token / M5token are reported, and may rise)
const RATCHET = METRICS.filter((k) => !/token$/.test(k));
function measure(s) {
  const legacyFile = Object.values(LEGACY).reduce((a, rx) => a + (rx.test(s) ? 1 : 0), 0);
  return {
    M1: smallText(s),
    M2: cnt(s, RX.M2),
    M3: cnt(s, RX.M3),
    M4default: cnt(s, RX.M4default),
    M4token: cnt(s, RX.M4token),
    M5default: cnt(s, RX.M5default),
    M5token: cnt(s, RX.M5token),
    M8: cnt(s, RX.M8),
    M9: cnt(s, RX.M9),
    M10: legacyFile, // files importing the legacy Button + Card + Badge (one per primitive per file)
    M11: cnt(s, RX.M11),
    M12: cnt(s, RX.M12),
  };
}
function cssMeasure(srcs) {
  const sizes = new Set();
  const radii = new Set();
  const timings = new Set();
  for (const raw of srcs) {
    const s = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of s.matchAll(/font-size\s*:\s*([^;}]+)/g)) sizes.add(m[1].trim());
    for (const m of s.matchAll(/border(?:-[\w-]+)?-radius\s*:\s*([^;}]+)/g)) radii.add(m[1].trim());
    for (const m of s.matchAll(/(?<![\w-])(?:transition|animation)\s*:\s*([^;}]+)/g)) {
      for (const part of m[1].split(/,(?![^(]*\))/)) {
        const toks = part.trim().split(/\s+/);
        const d = toks.find((x) => /^\d*\.?\d+m?s$/.test(x));
        const e = toks.find((x) => /^(?:ease|linear|cubic|steps|var\(--ease)/.test(x)) || 'ease';
        if (d) timings.add(`${/ms$/.test(d) ? parseFloat(d) : parseFloat(d) * 1000} ${e}`);
      }
    }
  }
  return { M6fontSizes: sizes.size, M6radii: radii.size, M7timings: timings.size, timingList: [...timings].sort() };
}

// ---------------------------------------------------------------- scope
const isAdmin = (r) =>
  r.startsWith('app/(site)/admin/') ||
  r.startsWith('components/admin/') ||
  r.startsWith('app/(site)/(admin-auth)/') ||
  /^app\/\((?:admin-[\w-]+|coverage-fixture|syllabus-fixture|master-tree-fixture|image-upload-fixture|mfa-fixture|questions-fixture|lessons-fixture|notes-fixture)\)\//.test(r);
const tsx = [...walk(path.join(ROOT, 'app'), /\.tsx$/), ...walk(path.join(ROOT, 'components'), /\.tsx$/)];
const css = [...walk(path.join(ROOT, 'app'), /\.css$/), ...walk(path.join(ROOT, 'components'), /\.css$/)];
const zero = () => Object.fromEntries(METRICS.map((k) => [k, 0]));
const totals = { student: zero(), admin: zero() };
const files = { student: 0, admin: 0 };
const perFile = {};
for (const f of tsx) {
  const r = rel(f);
  const scope = isAdmin(r) ? 'admin' : 'student';
  const m = measure(fs.readFileSync(f, 'utf8'));
  perFile[r] = { scope, m };
  files[scope]++;
  for (const k of METRICS) totals[scope][k] += m[k];
}
const cssNow = cssMeasure(css.map((f) => fs.readFileSync(f, 'utf8')));

// ---------------------------------------------------------------- tests
console.log('DESIGN-V2-1 drift ledger');
const WRITE = process.argv.includes('--write');
const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
const top = (scope, k) =>
  Object.entries(perFile)
    .filter(([, v]) => v.scope === scope && v.m[k] > 0)
    .sort((a, b) => b[1].m[k] - a[1].m[k])
    .slice(0, 5)
    .map(([f, v]) => `${f}: ${v.m[k]}`)
    .join(', ');

test('L-0 coverage: ≥ 300 student and ≥ 150 admin .tsx files, ≥ 8 stylesheets incl. app/globals.css', () => {
  assert(files.student >= 300 && files.admin >= 150, `student ${files.student} (min 300), admin ${files.admin} (min 150)`);
  assert(css.length >= 8 && css.some((f) => rel(f) === 'app/globals.css'), `stylesheets ${css.length} (min 8)`);
  return `student ${files.student} · admin ${files.admin} · ${css.length} stylesheets`;
});

test('L-1 self-test: the counters give the known answer on a fixed sample', () => {
  const sample = [
    'text-[10px] text-[11.5px] text-[12px] text-[0.7rem] text-[1rem]', // M1 3 · M2 5
    'font-black font-extrabold font-bold', // M3 2
    'rounded-lg rounded-2xl rounded-full rounded rounded-card rounded-t-control', // M4 2 vs 2
    'shadow-sm shadow-xl shadow-e1 shadow-none', // M5 2 vs 1
    'transition-all transition-colors animate-in fade-in zoom-in-95 slide-in-from-bottom-2 animate-spin', // M8 1 · M9 1 · dead 4
    'bg-slate-100 text-blue-700 border-rose-200/60 bg-primary-700 text-cl-blue', // M11 3
    'dark:bg-black dark:text-white', // M12 2
    'import { Button } from "@/components/ui/legacy/button"; import { Card } from "@/components/ui/legacy/card";', // M10 2
  ].join('\n');
  const m = measure(sample);
  const want = { M1: 3, M2: 5, M3: 2, M4default: 2, M4token: 2, M5default: 2, M5token: 1, M8: 1, M9: 1, M10: 2, M11: 3, M12: 2 };
  const off = METRICS.filter((k) => m[k] !== want[k]).map((k) => `${k} ${m[k]} (want ${want[k]})`);
  assert(off.length === 0, off.join(', '));
  assert(cnt(sample, RX.deadAny) === 4, `dead classes ${cnt(sample, RX.deadAny)} (want 4)`);
  const c = cssMeasure(['a{font-size:12px;border-radius:12px;transition:opacity 200ms ease-out, transform .2s ease-out}', 'b{font-size:14px;border-top-left-radius:12px;animation:x 0.6s ease}']);
  assert(c.M6fontSizes === 2 && c.M6radii === 1 && c.M7timings === 2, `css ${JSON.stringify({ ...c, timingList: undefined })}`);
  return 'tsx + css counters';
});

function ratchet(scope) {
  assert(base, `baseline missing: run with --write to record ${rel(BASELINE)}`);
  const was = base.totals[scope];
  const rose = RATCHET.filter((k) => totals[scope][k] > was[k]);
  assert(rose.length === 0, rose.map((k) => `${k} rose ${was[k]} → ${totals[scope][k]} (top files: ${top(scope, k)})`).join('\n        '));
  const fell = RATCHET.filter((k) => totals[scope][k] < was[k]);
  return METRICS.map((k) => `${k} ${totals[scope][k]}`).join(' · ') + (fell.length ? ` (lower than baseline: ${fell.join(', ')}; re-record with --write)` : '');
}
test('L-2 student ratchet: no M-count rises above the recorded ledger', () => ratchet('student'));
test('L-3 admin ratchet (admin pinned in DESIGN-V2-1): no M-count rises above the recorded ledger', () => ratchet('admin'));

test('L-4 stylesheet ratchet: M6 distinct font sizes / radii and M7 timing combinations do not rise', () => {
  assert(base, 'baseline missing');
  const rose = ['M6fontSizes', 'M6radii', 'M7timings'].filter((k) => cssNow[k] > base.css[k]);
  const added = cssNow.timingList.filter((t) => !base.css.timingList.includes(t));
  assert(rose.length === 0, rose.map((k) => `${k} rose ${base.css[k]} → ${cssNow[k]}`).join('; ') + (added.length ? ` (new timings: ${added.join(' | ')})` : ''));
  return `font sizes ${cssNow.M6fontSizes} · radii ${cssNow.M6radii} · timings ${cssNow.M7timings}`;
});

test('L-5 the student side has no dead animation classes (animate-in / fade-in / zoom-in-N / slide-in-from-…)', () => {
  const bad = Object.entries(perFile)
    .filter(([, v]) => v.scope === 'student')
    .map(([f]) => [f, cnt(fs.readFileSync(path.join(ROOT, f), 'utf8'), RX.deadAny)])
    .filter(([, n]) => n > 0)
    .map(([f, n]) => `${f}: ${n}`);
  assert(bad.length === 0, bad.join(', '));
  return `${files.student} student files clean`;
});

const g = fs.readFileSync(path.join(ROOT, 'app/globals.css'), 'utf8');
test('L-6 motion tokens (D8): 120 / 200 / 300 / 600 ms, ease-standard, ease-out = Tailwind default', () => {
  const want = { 'dur-micro': '120ms', 'dur-enter': '200ms', 'dur-sheet': '300ms', 'dur-story': '600ms', 'ease-standard': 'cubic-bezier(0.2, 0, 0, 1)', 'ease-out': 'cubic-bezier(0, 0, 0.2, 1)' };
  const off = [];
  for (const [k, v] of Object.entries(want)) {
    const defs = [...g.matchAll(new RegExp(`--${k}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
    if (defs.length !== 1 || defs[0] !== v) off.push(`--${k}: ${defs.join(' / ') || 'missing'} (want exactly one: ${v})`);
  }
  const tw = path.join(ROOT, 'node_modules/tailwindcss/theme.css');
  if (fs.existsSync(tw)) {
    const d = /--ease-out\s*:\s*([^;]+);/.exec(fs.readFileSync(tw, 'utf8'));
    if (!d || d[1].trim() !== want['ease-out']) off.push(`Tailwind's default --ease-out is ${d && d[1]}: ours would change every ease-out class`);
  }
  const extra = [...g.matchAll(/--dur-([\w-]+)\s*:/g)].map((m) => m[1]).filter((n) => !['micro', 'enter', 'sheet', 'story'].includes(n));
  if (extra.length) off.push(`other duration tokens: ${extra.join(', ')}`);
  assert(off.length === 0, off.join('; '));
  return Object.entries(want).map(([k, v]) => `${k} ${v}`).join(' · ');
});

test('L-7 one global reduced-motion guard (spin / ping / pulse / bounce stop; transitions finish at once)', () => {
  const blocks = [...g.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]);
  const guard = blocks.find((b) => /\.animate-spin/.test(b));
  assert(guard, 'no @media (prefers-reduced-motion: reduce) block for the Tailwind animations in app/globals.css');
  for (const c of ['animate-spin', 'animate-ping', 'animate-pulse', 'animate-bounce']) assert(new RegExp(`\\.${c}\\b`).test(guard), `.${c} missing from the guard`);
  assert(/animation:\s*none\s*!important/.test(guard), 'the guard must set animation: none !important');
  assert(/\*,\s*::before,\s*::after\s*\{[^}]*transition-duration:\s*0\.01ms\s*!important/.test(guard), 'the guard must end transitions at once (transition-duration: 0.01ms !important)');
  // the guard sits at the top level (outside every @layer), so it wins over the utilities
  const noComments = g.replace(/\/\*[\s\S]*?\*\//g, (c) => ' '.repeat(c.length));
  const at = noComments.indexOf('@media (prefers-reduced-motion: reduce)', noComments.indexOf('.animate-spin') - 400);
  let depth = 0;
  for (let i = 0; i < at; i++) depth += noComments[i] === '{' ? 1 : noComments[i] === '}' ? -1 : 0;
  assert(at > 0 && depth === 0, `the guard must be a top-level rule (found at nesting depth ${depth})`);
  return 'top level (unlayered), 4 animations + transitions';
});

if (WRITE) {
  const rose = ['student', 'admin'].flatMap((s) => (base ? RATCHET.filter((k) => totals[s][k] > base.totals[s][k]).map((k) => `${s} ${k}`) : []));
  const cssRose = base ? ['M6fontSizes', 'M6radii', 'M7timings'].filter((k) => cssNow[k] > base.css[k]) : [];
  if (rose.length || cssRose.length) {
    console.log(`  REFUSED --write: counts rose (${[...rose, ...cssRose].join(', ')}) — a ratchet only goes down`);
    process.exit(1);
  }
  const out = {
    $comment:
      'DESIGN-V2-1 drift ledger (decision #125, DESIGN_SYSTEM.md §10). Counts may only go down. student = app/ + components/ .tsx outside the admin; admin = app/(site)/admin, components/admin, the admin-auth group and admin fixtures. M4token / M5token are token uses (reported, may rise). Written by scripts/test_design_v2_ledger.cjs --write.',
    recordedAt: new Date().toISOString().slice(0, 10),
    files,
    totals,
    css: cssNow,
  };
  fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
  fs.writeFileSync(BASELINE, JSON.stringify(out, null, 2) + '\n');
  console.log(`  WROTE ${rel(BASELINE)}`);
}

console.log(`\nDESIGN-V2-LEDGER: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
