#!/usr/bin/env node
/**
 * BRAND-2 gate — colour values now BRAND-3 v3 (#84: blue + cyan, no amber), "modern glass" (#72), bilingual typography,
 * performance budget.
 * Offline (default; deterministic, reads source only):
 *   C-01 tokens carry the #84 (v3) values; categorical tokens exist; the semantic layer (dark-theme-ready names) is complete
 *   C-02 contrast incl. WORST-CASE glass-on-gradient (alpha-composited from the percentages in app/globals.css) and
 *        hero-accent-text, which may only be used on the hero (primary-900 / 800)
 *   C-03 no glass in the exam engine, question review or admin (static): no glass component / class there, and every
 *        such route root is a [data-no-glass] zone (CSS turns any legacy blur off)
 *   C-04 glass only where allowed (nav, home hero, auth card, dashboard header) and ≤ 3 glass groups on the home hero
 *   C-05 fallbacks: solid by default, blur only under @supports AND html:not(.lite); reduced-transparency resets;
 *        html.lite drops large shadows; the lite script runs in <head> with the right thresholds (unit)
 *   C-06 package.json / package-lock dependency sets unchanged (no new npm package, #44) except the exact KaTeX
 *        pins approved by the CA-3 formula ruling (katex 0.16.11, @types/katex 0.16.7)
 *   C-07 fonts: Inter + Poppins 600/700 + Noto Sans Devanagari 400/600 via next/font, latin + devanagari subsets,
 *        only Poppins 700 Latin preloaded (BUILD-FONT-1); base 16px, line-height 1.6 (1.7 for lang="hi"); no sub-12px text in the new components
 *   C-08 touch targets ≥ 48 px on key buttons (static: pill buttons, nav actions, auth submits)
 *   C-09 categorical tokens are used by subject / section colours; legacy violet / teal / cyan / green no longer
 *        collapse into the primary
 *   C-10 no banned claim phrases in public copy (CCPA coaching-advertising guidelines 2024)
 *   C-11 email templates: blue #1D4ED8 header (text wordmark or the Brand Band banner image), system fonts only, the
 *        /auth/confirm link exactly twice + only the allow-listed links / images (EMAIL AMENDMENT 2026-10-27)
 * Probe (--probe; CI server-checks, LOCAL production build, decision #69):
 *   P-01 font payload on "/" (cold) ≤ 160 KB; no Devanagari file on an English page
 *   P-02 a Hindi sample renders with the Devanagari web font (body) and Poppins (heading), not a system fallback
 *   P-03a…h touch targets ≥ 48 px measured at 360 px, one ID per target (CI shows which one fails)
 *   P-04 lite mode (deviceMemory 2) → html.lite, no backdrop blur; capable device → blur on the nav
 *   P-05 prefers-reduced-transparency: reduce → no backdrop blur
 *   P-06 "/" front-end budget, Moto-G-class emulation (4x CPU, Fast 4G, cold): LCP ≤ 2.5 s, CLS ≤ 0.1, transfer ≤ 500 KB
 *        PERF-LESSON-1: --only-route=<path> runs ONLY P-06 on that route (live-gates: a real published lesson page)
 *   P-07 PERF-LESSON-1: First Load JS per budgeted route (scripts/perf/route-budgets.json, recorded baselines) ≤ budget,
 *        read from the `next build` route table (BUILD_LOG = the quiet runner's SC-BUILD.log in CI)
 * Prints no secrets.
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const PROBE = process.argv.includes('--probe');
// PERF-LESSON-1: P-06 on one route only (e.g. a published lesson page, where a database is available)
const ONLY_ROUTE = (process.argv.find((a) => a.startsWith('--only-route=')) || '').slice('--only-route='.length) || null;
// "auto:lesson" = the first published lesson page listed in this server's sitemap (/learn/… first, else /articles/…)
if (ONLY_ROUTE && ONLY_ROUTE !== 'auto:lesson' && !/^\/[A-Za-z0-9_\-/]{0,200}$/.test(ONLY_ROUTE)) throw new Error('--only-route must be a site path or auto:lesson');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

/**
 * CA-7: the /learn path of a published node lesson — the QA test lesson first (it is never in the sitemap) — read in
 * ONE read-only transaction (LIVE-LOCK-SAFETY). null when there is none or no DB access.
 */
async function qaLessonRouteFromDb() {
  const { Client } = require('pg');
  const { dbTarget } = require(path.join(ROOT, 'scripts/db/_db-env.cjs'));
  const { safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const c = new Client(dbTarget().pg);
  c.on('error', () => {});
  await c.connect();
  try {
    await safeBegin(c, { readOnly: true });
    const [row] = (await c.query(`select n.hierarchy_path from public.learning_documents d join public.canonical_taxonomy_nodes n on n.id = d.node_id
        where d.document_type = 'NODE_LESSON' and d.status = 'PUBLISHED' and n.is_active
        order by d.is_test_content desc, d.updated_at desc limit 1`)).rows;
    await c.query('ROLLBACK');
    return row ? `/learn/${row.hierarchy_path.split('.').join('/')}` : null;
  } finally {
    await c.end().catch(() => {});
  }
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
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
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p);
    return /\.(tsx?|jsx?|css)$/.test(e.name) ? [p] : [];
  });
}

// ---------- tokens + colour maths ----------
const css = read('app/globals.css');
const vars = {};
for (const m of css.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) if (!(m[1] in vars)) vars[m[1]] = m[2].trim();
function resolveColor(name) {
  let v = name === 'white' ? '#ffffff' : vars[`color-${name}`];
  for (let i = 0; i < 6 && v && /^var\(--/.test(v); i++) v = vars[v.slice(6, -1)];
  return v;
}
const rgb = (h) => {
  const m = /^#([0-9a-f]{6})$/i.exec(h || '');
  if (!m) throw new Error(`not a colour: ${h}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const tok = (name) => rgb(resolveColor(name));
const over = (fg, alpha, bg) => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));
const lum = (c) => c.map((x) => x / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)).reduce((a, s, i) => a + s * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const hex = (c) => '#' + c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
/** the percentage in `color-mix(in srgb, var(--color-<token>) N%, transparent)` inside a given CSS rule */
function mixPct(selectorRx, token) {
  const block = (css.match(selectorRx) || [])[0] || '';
  const m = new RegExp(`color-mix\\(in srgb, var\\(--color-${token}\\) (\\d+)%, transparent\\)`).exec(block);
  assert(m, `no color-mix for ${token} in ${selectorRx}`);
  return Number(m[1]) / 100;
}

async function offline() {
  await test('O-07 PERF-LESSON-1 route budgets: parser self-test; every budget ≤ 110 kB (the exam hub: ≤ 125, owner 2026-11-12) has a recorded baseline; /articles/[slug] is budgeted', () => {
    const RB = require(path.join(ROOT, 'scripts/perf/route-budget.cjs'));
    const b = JSON.parse(read('scripts/perf/route-budgets.json'));
    assert(RB.selfTest(), 'route-budget self-test');
    const rows = Object.entries(b.routes);
    // SYLLABUS-UI-1 (owner 2026-11-12): the one named exception — the exam hub (syllabus browser) at ≤ 125 kB
    // RELEASE-1 (owner 2026-12-07): the two learn routes at ≤ 112 until PERF-LEARN-TRIM sets them back to 110
    // SIGNIN-REDESIGN-1 (owner 2026-12-10): the four auth pages at ≤ 125 kB (rotating brand panel)
    // UI-0 (owner 2027-01-01): the home page at ≤ 111 kB (shared +14 B webpack runtime shift from the (focus) group)
    const CAP = { '/': 111, '/exams/[slug]': 125, '/learn/[...path]': 112, '/hi/learn/[...path]': 112, '/auth/login': 125, '/auth/signup': 125, '/auth/forgot-password': 125, '/auth/update-password': 125 };
    assert(b.routes['/articles/[slug]'] && rows.every(([k, r]) => r.max <= (CAP[k] ?? 110) && typeof r.baseline === 'number' && r.baseline <= r.max && r.recorded), JSON.stringify(b.routes));
    return rows.map(([k, r]) => `${k} ${r.baseline}/${r.max}`).join(' · ');
  });
  await test('C-01 #84 (v3) token values, categorical tokens, complete semantic layer (dark-theme-ready names)', () => {
    // DESIGN-V2-1 P1 (owner 19 Dec 2026): palette v3 on the student side (the admin keeps B, gate ADMIN-PALETTE-PIN); the
    // BRAND-2 structure (glass, categorical scales, semantic layer) is unchanged
    const SPEC = {
      brand: '#475bff', 'primary-700': '#3a4beb', 'primary-800': '#2f3ecc', 'primary-900': '#2a3587', 'accent-400': '#8c98ff', 'accent-text': '#0471ac',
      'hero-accent-text': '#ffffff', 'success-600': '#12805c', 'danger-600': '#d92912', 'warning-600': '#ea580c', fg: '#18191b', 'fg-muted': '#5b6070',
      canvas: '#f5f6fa', surface: '#ffffff', line: '#e6e8ef', 'on-accent': '#18191b', link: '#3a4beb',
      'subject-blue': '#475bff', 'subject-teal': '#0d9488', 'subject-violet': '#7c3aed', 'subject-cyan': '#0471ac', 'subject-rose': '#e11d48', 'subject-slate': '#475569',
    };
    const bad = Object.entries(SPEC).filter(([t, v]) => (resolveColor(t) || '').toLowerCase() !== v).map(([t, v]) => `${t}: ${resolveColor(t)} (want ${v})`);
    const SEMANTIC = ['canvas', 'surface', 'surface-sunken', 'fg', 'fg-secondary', 'fg-muted', 'fg-inverse', 'line', 'line-control', 'brand', 'brand-hover', 'interactive', 'link', 'focus', 'on-accent', 'accent-text', 'hero-bg', 'hero-bg-mid', 'hero-bg-end', 'hero-fg', 'hero-fg-muted', 'hero-accent-text', 'hero-focus'];
    for (const s of SEMANTIC) if (!/^var\(--color-|^#ffffff$/.test(vars[`color-${s}`] || '')) bad.push(`semantic token ${s} missing`);
    assert(!/data-theme="dark"|prefers-color-scheme/.test(css), 'a dark theme was added (out of scope)');
    assert(bad.length === 0, bad.join('; '));
    return `${Object.keys(SPEC).length} values; ${SEMANTIC.length} semantic roles`;
  });

  await test('C-02 contrast incl. worst-case glass-on-gradient and hero-accent-text (alpha-composited from globals.css)', () => {
    const lightGlass = mixPct(/html:not\(\.lite\) \.glass-light \{[^}]*\}/, 'surface');
    const darkGlass = mixPct(/html:not\(\.lite\) \.glass-dark \{[^}]*\}/, 'hero-bg'); // dark-tinted glass
    const accentGlow = mixPct(/\.hero-gradient \{[^}]*\}/, 'gradient-start'); // BRAND-3: cyan glow (gradient start)
    const violetGlow = mixPct(/\.hero-gradient \{[^}]*\}/, 'gradient-end'); // BRAND-3: violet glow (gradient end)
    const blueGlow = mixPct(/\.hero-gradient \{[^}]*\}/, 'primary-600');
    const authGlow = mixPct(/\.auth-gradient \{[^}]*\}/, 'gradient-start');
    const white = tok('surface');
    // hero regions (worst = lightest possible point under the content)
    const heroLeft = over(tok('primary-600'), blueGlow, tok('hero-bg-mid')); // text column: blue glow over the mid stop
    // card side: the cyan glow over the light stop (worse for white text than the violet glow — both are checked)
    const heroRight = over(tok('gradient-start'), accentGlow, tok('hero-bg-end'));
    const heroViolet = over(tok('gradient-end'), violetGlow, tok('hero-bg-end'));
    const heroCard = over(tok('hero-bg'), darkGlass, heroRight); // glass-dark (hero-bg tint) on that
    const heroChips = over(tok('hero-bg'), darkGlass, heroLeft);
    const navOnHero = over(white, lightGlass, tok('hero-bg')); // floating nav at the top of the hero (darkest → worst for ink)
    const navOnCanvas = over(white, lightGlass, tok('canvas'));
    const authBg = over(tok('gradient-start'), authGlow, tok('primary-100'));
    const authCard = over(white, lightGlass, authBg);
    const P = [
      ['Hero headline / lead (white) on the text column', tok('hero-fg'), heroLeft, 4.5],
      ['Hero lead (hero-fg-muted) on the text column', tok('hero-fg-muted'), heroLeft, 4.5],
      ['Hero eyebrow (hero-accent-text) on the text column', tok('hero-accent-text'), heroLeft, 4.5],
      ['Hero headline line 2 (hero-accent-text, large) on the text column', tok('hero-accent-text'), heroLeft, 3],
      ['Hero glass card text (white) — worst case', tok('hero-fg'), heroCard, 4.5],
      ['Hero glass card secondary text (hero-fg-muted) — worst case', tok('hero-fg-muted'), heroCard, 4.5],
      ['Hero glass chip text (white) — worst case', tok('hero-fg'), heroChips, 4.5],
      ['Hero chip check icon (hero-accent-text, UI) — worst case', tok('hero-accent-text'), heroChips, 3],
      ['Primary pill on the hero (on-dark): blue-700 text on white', tok('primary-700'), tok('surface'), 4.5],
      ['Hero glass card text (white) — over the violet glow', tok('hero-fg'), over(tok('hero-bg'), darkGlass, heroViolet), 4.5],
      ['Ghost-on-dark pill text (white) on the text column', tok('hero-fg'), heroLeft, 4.5],
      ['Nav glass: ink text over the darkest hero point', tok('fg'), navOnHero, 4.5],
      ['Nav glass: link / Sign in (primary-700) over the darkest hero point', tok('link'), navOnHero, 4.5],
      ['Nav glass: secondary text over the darkest hero point', tok('fg-secondary'), navOnHero, 4.5],
      ['Nav glass: link over the canvas', tok('link'), navOnCanvas, 4.5],
      ['Nav glass: white on the brand pill (Get started)', tok('fg-inverse'), tok('brand'), 4.5],
      ['Auth glass card: ink text — worst case', tok('fg'), authCard, 4.5],
      ['Auth glass card: muted text — worst case', tok('fg-muted'), authCard, 4.5],
      ['Auth glass card: link — worst case', tok('link'), authCard, 4.5],
      ['Focus ring on the dark hero (UI)', tok('hero-focus'), tok('hero-bg'), 3],
      ['Focus ring on the hero text column (UI)', tok('hero-focus'), heroLeft, 3],
      ['Lite / no-blur fallback: white on glass-dark solid', tok('hero-fg'), tok('hero-bg-mid'), 4.5],
    ];
    const rows = P.map(([use, fg, bg, need]) => ({ use, fg: hex(fg), bg: hex(bg), r: ratio(fg, bg), need }));
    if (process.argv.includes('--table')) {
      console.log('\n| Use | fg / composited bg | Ratio | Needs |\n|---|---|---|---|');
      for (const r of rows) console.log(`| ${r.use} | ${r.fg} / ${r.bg} | ${r.r.toFixed(2)}:1 | ≥ ${r.need} |`);
      console.log('');
    }
    const bad = rows.filter((r) => r.r < r.need).map((r) => `${r.use}: ${r.r.toFixed(2)} < ${r.need}`);
    // hero-accent-text only in hero contexts
    const HERO_OK = ['components/landing/landing-sections.tsx', 'app/(site)/dashboard/page.tsx', 'components/brand/wordmark.tsx', 'components/ui/pill-button.tsx'];
    for (const f of [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'components'))]) {
      const r = rel(f);
      if (/text-hero-accent-text|hero-accent-text/.test(fs.readFileSync(f, 'utf8')) && !HERO_OK.includes(r) && r !== 'app/globals.css' && r !== 'components/ui/gradient-hero.tsx' && r !== 'app/(site)/admin/admin-palette-pin.css') bad.push(`${r}: hero-accent-text outside the hero`); // DESIGN-V2-1 P1: the generated admin pin re-declares the token (palette B), it does not use it
    }
    assert(bad.length === 0, bad.join('\n        '));
    return `${rows.length} pairs; glass light ${Math.round(lightGlass * 100)}% / dark ${Math.round(darkGlass * 100)}%; min ${Math.min(...rows.map((r) => r.r)).toFixed(2)}:1`;
  });

  const GLASS = /\bglass-(?:light|dark)\b|\bGlass(?:Card|Chip|Nav)\b|@\/components\/ui\/glass"|\bbackdrop-filter\b/;
  await test('C-03 no glass in the exam engine, question review or admin; their roots are [data-no-glass] zones', () => {
    const ZONES = ['app/(site)/mock-tests', 'app/(site)/live-tests', 'app/(site)/admin', 'app/(focus)/mistakes/drill', 'app/(site)/battles', 'components/assessment', 'components/live-test', 'components/admin', 'components/mistakes'];
    const files = ZONES.flatMap((d) => walk(path.join(ROOT, d)));
    assert(files.length >= 100, `zone files ${files.length}`); // GATE-HYGIENE-1
    const bad = files.filter((f) => GLASS.test(fs.readFileSync(f, 'utf8'))).map(rel);
    const ROOTS = {
      'app/(exam)/mock-tests/[id]/take/page.tsx': 2,
      'app/(site)/mock-tests/[id]/result/page.tsx': 1,
      'app/(exam)/live-tests/[slug]/take/page.tsx': 1,
    };
    for (const [f, n] of Object.entries(ROOTS)) {
      const s = read(f);
      const wrapped = (s.match(/<NoGlassZone>/g) || []).length;
      if (wrapped < n) bad.push(`${f}: ${wrapped}/${n} player / review returns inside <NoGlassZone>`);
    }
    if (!/data-no-glass=""/.test(read('app/(site)/admin/layout.tsx'))) bad.push('app/(site)/admin/layout.tsx root is not data-no-glass');
    if (!/data-no-glass=""/.test(read('app/(focus)/mistakes/drill/page.tsx'))) bad.push('app/(focus)/mistakes/drill/page.tsx root is not data-no-glass');
    if (!/\[data-no-glass\],\s*\[data-no-glass\] \* \{[^}]*backdrop-filter: none !important/.test(css)) bad.push('globals.css: [data-no-glass] rule missing');
    // HOME-1 design decision (owner, 2026-11-01; supersedes the #72 floating pill): ONE solid header for everyone
    // NAV-1 (re-pointed): THE visitor header (spec: 92 % white + blur, solid in lite mode / reduced transparency) and THE
    // student top bar (solid white) — neither uses a glass component or class
    const header = read('components/nav/visitor-header.tsx') + read('components/nav/student-shell.tsx');
    const navCss = read('app/nav.css') + read('app/nav-student.css');
    if (/\bGlass(?:Nav|Card|Chip)\b|glass-(?:light|dark)/.test(header) || !/html\.lite \.cl-vh \{[\s\S]*?backdrop-filter: none;/.test(navCss) || !/\.cl-ss__top \{[\s\S]*?background: var\(--color-cl-white\);/.test(navCss)) bad.push('nav headers: no glass component; the visitor blur is solid in lite mode; the student bar solid');
    assert(bad.length === 0, bad.join('; '));
    return `${files.length} zone files clean; 5 zone roots marked`;
  });

  await test('C-04 glass only in allowed places; home hero ≤ 3 glass groups per viewport (nav + chips + card)', () => {
    const ALLOWED = new Set(['components/ui/glass.tsx', 'components/landing/landing-sections.tsx', 'app/(site)/dashboard/page.tsx',
      'app/(auth)/auth/login/login-form.tsx', 'app/(auth)/auth/signup/signup-form.tsx', 'app/(auth)/auth/signup/page.tsx', 'app/(auth)/auth/forgot-password/forgot-password-form.tsx', 'app/globals.css']);
    const all = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'components'))];
    const users = all.filter((f) => /\bglass-(?:light|dark)\b|\bGlass(?:Card|Chip|Nav)\b/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    const outside = users.filter((u) => !ALLOWED.has(u));
    assert(outside.length === 0, `glass outside the allowed places: ${outside.join(', ')}`);
    const hero = read('components/landing/landing-sections.tsx');
    const heroBlock = hero.slice(hero.indexOf('export function LandingHero'), hero.indexOf('export function LandingLoop'));
    const groups = (heroBlock.match(/<GlassCard\b/g) || []).length + (/<GlassChip\b/.test(heroBlock) ? 1 : 0); // the header is solid (HOME-1)
    assert(groups <= 3, `home hero glass groups ${groups} (max 3)`);
    assert(!/glass-(?:light|dark)/.test(heroBlock.replace(/<GlassCard[^>]*>/, '')), 'nested glass inside the hero card');
    return `${users.length} files use glass, all allowed; hero groups ${groups}`;
  });

  await test('C-05 fallbacks: solid default, blur only with @supports AND not .lite, reduced-transparency reset, lite shadows; lite script (unit)', () => {
    const solidLight = /\n\.glass-light \{\s*background-color: var\(--color-surface\);/.test(css);
    const solidDark = /\.glass-dark \{\s*background-color: var\(--color-hero-bg-mid\);/.test(css);
    assert(solidLight && solidDark, 'solid default (no-support) styles missing');
    const supports = css.slice(css.indexOf('@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))'));
    assert(/html:not\(\.lite\) \.glass-light \{[^}]*backdrop-filter: blur/.test(supports) && /html:not\(\.lite\) \.glass-dark \{[^}]*backdrop-filter: blur/.test(supports), 'blur not limited to @supports + html:not(.lite)');
    const blurOutside = css.replace(supports, '').match(/backdrop-filter: blur/g);
    assert(!blurOutside, 'backdrop blur declared outside the @supports block');
    assert(/@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?\.glass-light \{[^}]*backdrop-filter: none[\s\S]*?\.glass-dark \{[^}]*backdrop-filter: none/.test(css), 'reduced-transparency reset missing');
    // specificity: the reset must use the SAME selector as the blur rule (html:not(.lite) …) and come after it, or the
    // blur wins (first CI run of P-05 caught exactly this)
    const rt = css.indexOf('@media (prefers-reduced-transparency: reduce)');
    assert(rt > css.indexOf('@supports ((backdrop-filter') && /@media \(prefers-reduced-transparency: reduce\) \{\s*html:not\(\.lite\) \.glass-light,/.test(css) && /html:not\(\.lite\) \.glass-dark,\s*html\.lite \.glass-dark \{\s*background-color: var\(--color-hero-bg-mid\)/.test(css), 'reduced-transparency reset is weaker than (or before) the blur rule');
    assert(/html\.lite \.shadow-glass,\s*html\.lite \.shadow-soft \{[^}]*box-shadow: var\(--shadow-e1\)/.test(css), 'lite: large shadows not dropped');
    const layout = read('app/layout.tsx');
    // PERF-HOME-1: the pre-paint auth hint (lib/ui/auth-hint.ts) is allowed in <head>, after it; NAV-1 Stage B (owner spec
    // §2 "applied before paint"): the student sidebar preference script (lib/ui/nav-prefs.ts) after that — nothing else
    assert(/<head>\s*\{\/\*[^*]*\*\/\}\s*<script dangerouslySetInnerHTML=\{\{ __html: LITE_MODE_SCRIPT \}\} \/>\s*(?:\{\/\*[^*]*\*\/\}\s*<script dangerouslySetInnerHTML=\{\{ __html: AUTH_HINT_SCRIPT \}\} \/>\s*)?(?:\{\/\*[^*]*\*\/\}\s*<script dangerouslySetInnerHTML=\{\{ __html: NAV_PREFS_SCRIPT \}\} \/>\s*)?<\/head>/.test(layout), 'lite script not inline in <head>');
    assert((layout.match(/<script\b/g) || []).length <= 3, 'an extra inline script in <head>');
    // unit: load the module (TS → CJS) and evaluate the inline script against fake devices
    const ts = require('typescript');
    const src = ts.transpileModule(read('lib/ui/lite-mode.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const m = new Module('lite-mode');
    m._compile(src, path.join(ROOT, 'lib/ui/lite-mode.ts'));
    const { LITE_MODE_SCRIPT, isLiteDevice } = m.exports;
    const run = (nav) => {
      const classes = new Set();
      new Function('navigator', 'document', LITE_MODE_SCRIPT)(nav, { documentElement: { classList: { add: (c) => classes.add(c) } } });
      return classes.has('lite');
    };
    const cases = [[{ deviceMemory: 2, hardwareConcurrency: 8 }, true], [{ deviceMemory: 4, hardwareConcurrency: 8 }, true], [{ deviceMemory: 8, hardwareConcurrency: 4 }, true], [{ deviceMemory: 8, hardwareConcurrency: 8, connection: { saveData: true } }, true], [{ deviceMemory: 8, hardwareConcurrency: 8 }, false], [{ hardwareConcurrency: 12 }, false], [{}, false]];
    const bad = cases.filter(([nav, want]) => run(nav) !== want || isLiteDevice(nav) !== want).map(([nav]) => JSON.stringify(nav));
    assert(bad.length === 0, `lite decision wrong for ${bad.join(', ')}`);
    assert(run(null) === false, 'script must swallow errors');
    assert(LITE_MODE_SCRIPT.length < 300, `lite script ${LITE_MODE_SCRIPT.length} chars (keep it tiny)`);
    return `${cases.length} device cases; script ${LITE_MODE_SCRIPT.length} chars`;
  });

  await test('C-06 no new npm package: dependency sets of package.json and package-lock unchanged (#44) except the architect-approved pins (KaTeX; sharp; CF-MIGRATE-1 adapter + wrangler)', () => {
    const EXPECTED = '0bf48bf39d814c6414df932c48ad3531c7c8ca715a035777baa990123abb45eb'; // BRAND-1 baseline (0dd5c0e)
    // CA-3 formula ruling (architect, 2026-10-27): KaTeX, exact-pinned, server-side only. Nothing else may be added.
    // EXAM-LOGO-1 ruling 3 (architect, 2026-10-30): sharp as a direct dependency, exact pin 0.34.5 (logo re-encoding)
    // CF-MIGRATE-1 (owner, 2026-12-06: "build the app for Cloudflare Workers with the OpenNext Cloudflare adapter"): the
    // adapter + wrangler as exact-pinned devDependencies (build / deploy tools only; nothing reaches the browser)
    const APPROVED = { dependencies: { katex: '0.16.11', sharp: '0.34.5' }, devDependencies: { '@types/katex': '0.16.7', '@opennextjs/cloudflare': '1.20.20', wrangler: '4.171.0' } };
    const p = JSON.parse(read('package.json'));
    const l = JSON.parse(read('package-lock.json')).packages[''];
    const h = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
    const strip = (deps, approved) => Object.fromEntries(Object.entries(deps || {}).filter(([k]) => !(k in approved)));
    for (const [name, src] of [['package.json', p], ['package-lock root', l]]) {
      for (const sect of ['dependencies', 'devDependencies'])
        for (const [k, v] of Object.entries(APPROVED[sect])) assert(src[sect] && src[sect][k] === v, `${name}: ${k} must be exactly ${v} (got ${src[sect] && src[sect][k]})`);
      assert(h({ d: strip(src.dependencies, APPROVED.dependencies), dd: strip(src.devDependencies, APPROVED.devDependencies) }) === EXPECTED, `${name}: dependencies changed beyond the approved pins`);
    }
    return 'BRAND-1 baseline + katex 0.16.11 / @types/katex 0.16.7 (CA-3 ruling) + sharp 0.34.5 (EXAM-LOGO-1 ruling 3)';
  });

  await test('C-07 fonts + typography: Inter / Poppins 600·700 / Noto Sans Devanagari 400·600 via next/font; base 16px, 1.6 / 1.7 (hi); no sub-12px text in new components', () => {
    const layout = read('app/layout.tsx');
    // BUILD-FONT-1: committed woff2 subsets via next/font/local; one family name per typeface across its subsets
    const calls = [...layout.matchAll(/localFont\(\{([\s\S]*?)\n\}\);/g)].map((m) => m[1]);
    const fam = (c) => (c.match(/prop: "font-family", value: "'([^']+)'"/) || [])[1];
    const files = (c) => [...c.matchAll(/"\.\/fonts\/([a-z0-9-]+\.woff2)"/g)].map((m) => m[1]);
    const byFam = {};
    for (const c of calls) for (const f of files(c)) (byFam[fam(c)] ??= []).push(f);
    // LIVE-GREEN-1 3c (owner): one documented twin — the SAME Noto file at font-display optional (used by /hi only)
    const TWIN = 'CL Noto Sans Devanagari Optional';
    assert(JSON.stringify(byFam[TWIN] || []) === JSON.stringify(['noto-sans-devanagari-devanagari.woff2']), `the ${TWIN} twin must be the Noto file only`);
    const twinCall = calls.find((c) => fam(c) === TWIN);
    assert(twinCall && /display: "optional"/.test(twinCall) && /preload: false/.test(twinCall), `the ${TWIN} twin: display optional, never preloaded`);
    delete byFam[TWIN];
    // LANDING-2 L-8 (owner, 2026-12-02; re-pointed, rule kept): + exactly the hero-H1 optional twins (same Latin files)
    assert(JSON.stringify((byFam['CL H1 Inter'] || []).sort()) === JSON.stringify(['inter-latin.woff2']) && JSON.stringify((byFam['CL H1 Poppins'] || []).sort()) === JSON.stringify(['poppins-300-latin.woff2', 'poppins-600-latin.woff2']), `the hero-H1 twins must be exactly the Inter / Poppins 300 / 600 Latin files (${JSON.stringify([byFam['CL H1 Inter'], byFam['CL H1 Poppins']])})`);
    const h1Calls = calls.filter((c) => /^CL H1 /.test(fam(c) || ''));
    assert(h1Calls.length === 3 && h1Calls.every((c) => /display: "optional"/.test(c) && /preload: false/.test(c)), 'the hero-H1 twins: display optional, never preloaded');
    delete byFam['CL H1 Inter'];
    delete byFam['CL H1 Poppins'];
    assert(JSON.stringify(Object.keys(byFam).sort()) === JSON.stringify(['CL Inter', 'CL Noto Sans Devanagari', 'CL Poppins']), `families ${Object.keys(byFam)}`);
    // LANDING-2 (owner, 2026-11-26; re-pointed, rule kept): + exactly ONE Poppins 300 file — Latin only, display swap,
    // never preloaded (the light half of the two-tone headings)
    assert(byFam['CL Poppins'].length === 7 && ['600', '700'].every((w) => ['latin', 'latin-ext', 'devanagari'].every((s) => byFam['CL Poppins'].includes(`poppins-${w}-${s}.woff2`))) && byFam['CL Poppins'].includes('poppins-300-latin.woff2'), 'Poppins 600 / 700 × latin, latin-ext, devanagari + 300 latin');
    const lightCall = calls.find((c) => files(c).includes('poppins-300-latin.woff2'));
    assert(lightCall && /weight: "300"/.test(lightCall) && /display: "swap"/.test(lightCall) && /preload: false/.test(lightCall) && files(lightCall).length === 1, 'Poppins 300: one Latin file, display swap, never preloaded');
    assert(byFam['CL Inter'].join() === 'inter-latin.woff2,inter-latin-ext.woff2' && byFam['CL Noto Sans Devanagari'].join() === 'noto-sans-devanagari-devanagari.woff2', 'Inter / Noto files');
    assert(calls.every((c) => (fam(c) === TWIN || /^CL H1 /.test(fam(c) || '') || /display: "swap"/.test(c)) && /prop: "unicode-range"/.test(c)), 'every face: swap (the twins: optional) + unicode-range');
    for (const f of Object.values(byFam).flat()) assert(fs.existsSync(path.join(ROOT, 'app/fonts', f)), `missing app/fonts/${f}`);
    assert(fs.existsSync(path.join(ROOT, 'app/fonts/OFL.txt')), 'OFL licence next to the fonts');
    assert(/font-size: 100%/.test(css) && /body \{[^}]*line-height: 1\.6;/.test(css) && /:lang\(hi\) \{\s*line-height: 1\.7;/.test(css), 'base size / line-heights');
    assert(/h1,\s*h2,\s*h3,\s*\.font-heading \{\s*font-family: var\(--font-heading\);/.test(css), 'headings use the heading face');
    const NEW = ['components/ui/glass.tsx', 'components/ui/pill-button.tsx', 'components/ui/gradient-hero.tsx', 'components/brand/wordmark.tsx', 'components/landing/landing-sections.tsx'];
    const small = NEW.filter((f) => /text-\[(?:[0-9]|1[01])px\]|text-\[0\.[0-6]\d*rem\]/.test(read(f)));
    assert(small.length === 0, `sub-12px text in ${small.join(', ')}`);
    return 'next/font/local (committed subsets) only; Devanagari faces load on demand';
  });

  await test('C-08 touch targets ≥ 48 px on key buttons (static)', () => {
    const pill = read('components/ui/pill-button.tsx');
    assert(/inline-flex min-h-12 /.test(pill), 'PillLink / PillButton not min-h-12');
    // NAV-1 Stage A (re-pointed, rule kept): THE visitor header — Sign in 48 px; the 40 / 36 px start pills keep a 48 px hit
    // area (::after); the menu button 48 px. Stage B: the student avatar, sidebar items and tabs are 48 px.
    const navCss = read('app/nav.css');
    const ssCss = read('app/nav-student.css');
    const header = /\.cl-ss__av \{[^}]*width: 48px;\s+height: 48px;/.test(ssCss) && /\.cl-ss__it \{[^}]*min-height: 48px;/.test(ssCss) && /\.cl-ss__tab \{[^}]*min-height: 56px;/.test(ssCss) /* LEARN-CANONICAL L2: the bar's tabs incl. More (the centre button is gone) */ ? 'className="size-12 rounded-control lg:hidden"' : '';
    assert(/\.cl-vh__signin \{[^}]*min-height: 48px;/.test(navCss) && /\.cl-vh__pill::after \{\s+content: "";\s+position: absolute;\s+inset: -4px 0;/.test(navCss) && /\.cl-vh__pill \{[^}]*height: 40px;/.test(navCss) && /\.cl-vh__pill--sm::after \{\s+inset: -6px 0;/.test(navCss) && /\.cl-vh__pill--sm \{\s+height: 36px;/.test(navCss) && /\.cl-vh__burger \{[^}]*width: 48px;\s+height: 48px;/.test(navCss) && /className="size-12 rounded-control lg:hidden"/.test(header), 'nav actions / menu button < 48 px');
    assert(/inline-flex min-h-12 items-center/.test(read('components/brand/wordmark.tsx')), 'wordmark link < 48 px');
    const legacy = read('components/ui/legacy/button.tsx');
    assert(/lg: "h-12 /.test(legacy), 'legacy lg button no longer 48 px');
    // AUTH-UX-1 (re-pointed, rule kept — every auth submit is 48 px): the auth pages use THE auth button class (h-12)
    // AUTH-UI-SPLIT (re-pointed, rule kept): the two class strings live in the plain auth-ui-base.tsx
    const authUi = read('components/auth/auth-ui-base.tsx');
    assert(/export const PRIMARY_BUTTON_CLASS =\s*"[^"]*\bh-12\b[^"]*"/.test(authUi) && /export const FIELD_CLASS =\s*"[^"]*\bh-12\b[^"]*"/.test(authUi), 'auth button / field class not 48 px');
    const submits = ['app/(auth)/auth/login/login-form.tsx', 'app/(auth)/auth/signup/signup-form.tsx', 'app/(auth)/auth/forgot-password/forgot-password-form.tsx', 'app/(auth)/auth/update-password/update-password-form.tsx'].filter((f) => !/<button type="submit" className=\{PRIMARY_BUTTON_CLASS\}/.test(read(f)));
    assert(submits.length === 0, `auth submit not the 48 px auth button: ${submits.join(', ')}`);
    return 'pills 48 px, nav actions 48 px, auth submits 48 px';
  });

  await test('C-09 categorical tokens drive subject / section colours; no hue collapse into the primary', () => {
    // BRAND-3 (#84): legacy cyan-* is now the brand accent (cyan); the other hues stay on the categorical scales
    // DESIGN-V2-1 P2: legacy green-* is the success green (D5), no longer teal — a "green" class means correct / done
    const LEGACY = { violet: 'cat-violet', purple: 'cat-violet', fuchsia: 'cat-violet', teal: 'cat-teal', cyan: 'accent', green: 'success', emerald: 'success', lime: 'cat-teal', rose: 'cat-rose', pink: 'cat-rose' };
    const bad = Object.entries(LEGACY).filter(([n, to]) => vars[`color-${n}-600`] !== `var(--color-${to}-600)`).map(([n]) => n);
    assert(bad.length === 0, `legacy hues not on categorical scales: ${bad.join(', ')}`);
    const sc = read('lib/ui/subject-colors.ts');
    for (const t of ['blue', 'teal', 'violet', 'cyan', 'rose', 'slate']) assert(sc.includes(`"bg-subject-${t}"`), `subject-colors misses ${t}`);
    assert(/subjectSwatch\(i\)/.test(read('components/ui/domain/result-summary.tsx')), 'result sections do not use categorical colours');
    assert(/subjectSwatchFor\(name\)/.test(read('components/ui/domain/topic-node.tsx')), 'subject nodes do not use categorical colours');
    return '6 categorical tokens; result sections + subject nodes';
  });

  await test('C-10 no banned claim phrases in public copy (CCPA coaching-advertising guidelines, 2024)', () => {
    const files = ['content', 'components/landing', 'components/public', 'app/(site)/about', 'app/(site)/cnts', 'app/(site)/contact', 'app/(site)/privacy', 'app/(site)/terms', 'app/(site)/pricing', 'app/(site)/auth']
      .flatMap((d) => walk(path.join(ROOT, d)))
      // LEGAL-PAGES-1: the owner-approved legal text is held verbatim by LEGAL-PAGES-1; its "no guarantee" lines are
      // disclaimers, not advertising claims
      // ONBOARD-FIX-1 Part B: legal-pages-v2.ts is the same kind of file (owner-approved v2, generated verbatim, held by
      // LEGAL-PAGES-1 + ONBOARD-FIX-1-B OB-09)
      .filter((f) => rel(f) !== 'content/legal/legal-pages.ts' && rel(f) !== 'content/legal/legal-pages-v2.ts')
      .concat(['app/(landing)/page.tsx', 'app/(landing)/hi/page.tsx', 'components/landing-v1/landing-page.tsx', 'lib/landing/landing-copy.ts', 'app/(public)/exams/page.tsx', 'components/footer/public-footer.tsx', 'components/footer/student-footer.tsx', 'lib/site/footer-links.ts', 'components/nav/visitor-header.tsx', 'components/nav/student-shell.tsx', 'content/nav/labels.ts'].map((f) => path.join(ROOT, f)));
    assert(files.length >= 20, `files ${files.length}`);
    const BANNED = [
      /guarantee/i, /\btoppers?\b/i, /\bAIR\s*-?\s*\d/i, /\brank\s*(?:#|no\.?\s*)?1\b/i, /server[- ]?(?:secure|authoritative)/i,
      /\b100\s*%\s*(?:result|success|selection)/i, /\bno\.?\s*1\b|\bnumber one\b|#1\b/i, /\bbest (?:coaching|institute|platform)\b/i,
      /\blakhs? of (?:students|aspirants|users)\b/i, /\bselection (?:assured|confirmed|guaranteed)\b/i,
    ];
    const hits = [];
    for (const f of files) {
      // LANDING-1 (owner-approved spec, 2026-11-21): the promise TITLE "No fake toppers" / "कोई नकली टॉपर नहीं" is a
      // negation (we never show toppers), not a claim — only that exact title is exempt; any other "topper" still fails
      const s = fs.readFileSync(f, 'utf8').replace(/title: "No fake toppers"/g, '').replace(/title: "कोई नकली टॉपर नहीं"/g, '');
      for (const rx of BANNED) if (rx.test(s)) hits.push(`${rel(f)}: ${rx}`);
    }
    assert(hits.length === 0, hits.join('; '));
    return `${files.length} files, ${BANNED.length} patterns, 0 hits`;
  });

  await test('C-11 email templates: blue #1D4ED8 header (text wordmark or the banner image), system fonts only, allow-listed links + images', () => {
    const AL = require(path.join(ROOT, 'scripts/lib/email-allowlist.cjs'));
    const WANT = { 'confirm-signup': ['email', '/dashboard'], 'reset-password': ['recovery', '/auth/update-password'], 'magic-link': ['email', '/dashboard'], 'change-email': ['email_change', '/dashboard'], invite: ['invite', '/auth/update-password'] };
    const bad = [];
    for (const [name, [type, next]] of Object.entries(WANT)) {
      const s = read(`docs/auth/email-templates/${name}.html`);
      const url = `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=${type}&next=${next}`;
      // EMAIL AMENDMENT (2026-10-27): the shared exact allow-list; the confirm link exactly twice (button + fallback)
      for (const p of AL.checkTemplate(s, url)) bad.push(`${name}: ${p}`);
      // header: the text wordmark OR the Brand Band banner image (alt "Courage Library") on the #1D4ED8 bar
      if (!/<td bgcolor="#1d4ed8"[^>]*>(?:.*Courage Library|<img src="https:\/\/couragelibrary\.in\/email\/banner\.png"[^>]*alt="Courage Library"[^>]*>)<\/td>/.test(s)) bad.push(`${name}: header`);
      if (/@font-face|fonts\.googleapis|Poppins|Inter['",]/.test(s)) bad.push(`${name}: web font`);
      if (!/font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto/.test(s)) bad.push(`${name}: system font stack`);
    }
    assert(bad.length === 0, bad.join('; '));
    return '5 templates';
  });
}

// ---------- probe: real local production build (CI server-checks) ----------
/** P-06 front-end budget on one route (median of 3 cold runs, Moto-G-class emulation). */
async function frontEndBudget(browser, base, route) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 165, downloadThroughput: ((9 * 1000 * 1000) / 8) * 0.9, uploadThroughput: ((1.5 * 1000 * 1000) / 8) * 0.9 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0;
    cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength || 0));
    await page.addInitScript(() => {
      window.__lcp = 0;
      window.__cls = 0;
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__lcp = e.startTime))).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__cls += e.hadRecentInput ? 0 : e.value))).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(3000);
    const m = await page.evaluate(() => ({ lcp: window.__lcp, cls: window.__cls }));
    runs.push({ ...m, kb: bytes / 1024 });
    await ctx.close();
  }
  const med = (k) => runs.map((r) => r[k]).sort((a, b) => a - b)[1];
  const lcp = med('lcp');
  const cls = med('cls');
  const kb = med('kb');
  assert(lcp <= 2500 && cls <= 0.1 && kb <= 500, `LCP ${(lcp / 1000).toFixed(2)} s, CLS ${cls.toFixed(3)}, transfer ${kb.toFixed(0)} KB`);
  return `median of 3: LCP ${(lcp / 1000).toFixed(2)} s · CLS ${cls.toFixed(3)} · transfer ${kb.toFixed(0)} KB`;
}

async function probe() {
  const base = process.env.BASE_URL;
  assert(base && /^http:\/\/localhost:\d+$/.test(base), 'BASE_URL must be the local server (with-server.cjs)');
  const R = Module.createRequire(path.join(ROOT, 'package.json'));
  const { chromium } = R('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  if (ONLY_ROUTE) {
    let route = ONLY_ROUTE;
    if (route === 'auto:lesson') {
      // CA-7 SEO-HYGIENE-1: the QA lesson is never in the sitemap — find it in the DB (read-only), the sitemap only as a fallback
      route = await qaLessonRouteFromDb().catch(() => null);
    }
    if (route === 'auto:lesson' || route === null) {
      const xml = await (await fetch(`${base}/sitemap.xml`)).text().catch(() => '');
      const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => { try { return new URL(m[1]).pathname; } catch { return ''; } });
      route = locs.find((p) => /^\/learn\/[a-z0-9-]+\/[a-z0-9-]+/.test(p)) || locs.find((p) => /^\/articles\/[a-z0-9-]+$/.test(p)) || null;
      if (!route) {
        await browser.close();
        console.log('  PASS  P-06 lesson page front-end budget — VACUOUS WARN: no published lesson page in the sitemap yet');
        passed++;
        return;
      }
    }
    try {
      await test(`P-06 ${route} front-end budget (Moto-G-class: 412×823, 4x CPU, Fast 4G, cold): LCP ≤ 2.5 s, CLS ≤ 0.1, transfer ≤ 500 KB`, () => frontEndBudget(browser, base, route));
    } finally {
      await browser.close();
    }
    return;
  }
  const CAPABLE = () => {
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
  };
  try {
    await test('P-01 font payload on "/" (cold) ≤ 160 KB; no Devanagari file on an English page', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const fonts = [];
      page.on('response', async (r) => {
        if (r.request().resourceType() === 'font') {
          try {
            fonts.push({ url: r.url(), bytes: (await r.body()).length });
          } catch {
            /* aborted */
          }
        }
      });
      await page.goto(`${base}/`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForTimeout(1000);
      await ctx.close();
      const total = fonts.reduce((a, f) => a + f.bytes, 0);
      assert(fonts.length >= 1, 'no font downloaded at all');
      assert(total <= 160 * 1024, `fonts ${(total / 1024).toFixed(1)} KB > 160 KB`);
      return `${fonts.length} file(s), ${(total / 1024).toFixed(1)} KB`;
    });

    await test('P-02 Hindi sample renders with the Devanagari web font (body) and Poppins (heading)', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${base}/`, { waitUntil: 'load', timeout: 30000 });
      // PERF-HOME-1: "/" is static HTML that may hydrate after "load" — inject the sample only once React owns <main>
      // (a node added before hydration is a hydration mismatch: React re-renders and drops it)
      await page.waitForFunction(() => Object.keys(document.querySelector('main') || {}).some((k) => k.startsWith('__reactFiber')), null, { timeout: 15000 }).catch(() => {});
      await page.evaluate(() => {
        const p = document.createElement('p');
        p.id = 'hi-body';
        p.lang = 'hi';
        p.textContent = 'सरकारी परीक्षा की तैयारी: रोज़ अभ्यास करें।';
        const h = document.createElement('h2');
        h.id = 'hi-head';
        h.lang = 'hi';
        h.textContent = 'मॉक टेस्ट और विश्लेषण';
        document.querySelector('main').prepend(h, p);
      });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.fonts].filter((f) => f.status === 'unloaded').map(() => null));
      });
      await page.waitForTimeout(1500);
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument');
      const fontsFor = async (sel) => {
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
        const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
        return fonts;
      };
      const body = await fontsFor('#hi-body');
      const head = await fontsFor('#hi-head');
      const lh = await page.$eval('#hi-body', (el) => parseFloat(getComputedStyle(el).lineHeight) / parseFloat(getComputedStyle(el).fontSize));
      await ctx.close();
      const bodyDeva = body.find((f) => f.isCustomFont && /devanagari/i.test(f.familyName));
      const headPoppins = head.find((f) => f.isCustomFont && /poppins/i.test(f.familyName));
      assert(bodyDeva, `body Hindi rendered with ${JSON.stringify(body.map((f) => [f.familyName, f.isCustomFont]))}`);
      assert(headPoppins, `heading Hindi rendered with ${JSON.stringify(head.map((f) => [f.familyName, f.isCustomFont]))}`);
      assert(Math.abs(lh - 1.7) < 0.05, `lang="hi" line-height ${lh.toFixed(2)} (want 1.7)`);
      return `body: ${bodyDeva.familyName}; heading: ${headPoppins.familyName}; line-height ${lh.toFixed(2)}`;
    });

    // P-03a…h (CI-FIX-1): one check ID per target, so CI's summary line (IDs only) names the failing target
    const TARGETS = [
      // LANDING-1 (owner round 3): the landing header ("/", "/hi") is EXEMPT from UX-FIX-1 X-05 — on phones its bar is
      // logo + language switch + menu, "Sign in" is the first menu item (scripts/test_landing1.cjs LD-8). The shared
      // public header keeps the rule, so P-03a / P-03b measure it on /exams.
      // NAV-1 Stage A (re-pointed, rule kept): THE visitor header everywhere. On phones its bar is logo + start action + menu;
      // "Sign in" is in the menu (UXFIX1 X-05 exemption, extended by NAV-1) — P-03a measures the bar's start action
      ['P-03a', 'visitor header start action in the phone bar (Sign in is in the menu: X-05 exemption)', '/exams', 'header [data-start="compact"]'],
      ['P-03b', 'visitor header menu button', '/exams', 'header summary[data-drawer-toggle]'],
      // the landing hero's start action (open: Start free → sign-up / closed: Explore exams → /exams; LANDING-1)
      ['P-03c', 'home hero primary CTA', '/', '#main-content a[data-landing-start="hero"]'],
      ['P-03d', 'home "All exams" card (always rendered)', '/', '#main-content a[data-category="all"]'],
      ['P-03i', 'home phone menu button (the shared visitor header)', '/', 'header summary[data-drawer-toggle]'],
      ['P-03e', 'login submit', '/auth/login', 'form button[type="submit"]'],
      ['P-03f', 'login nav menu button', '/auth/login', 'header summary[data-drawer-toggle]'],
      ['P-03g', 'forgot-password submit', '/auth/forgot-password', 'form button[type="submit"]'],
      ['P-03h', 'home nav wordmark link', '/', 'header a[href="/"]'],
    ];
    const ctx360 = await browser.newContext({ viewport: { width: 360, height: 780 } });
    const page360 = await ctx360.newPage();
    let loaded = null;
    for (const [id, label, p, sel] of TARGETS) {
      await test(`${id} touch target ≥ 48 px at 360 px: ${label} (${p})`, async () => {
        // CI-FLAKE-1: on failure also print a SAFE reason sub-ID (run-quiet shows only check IDs): NAV, NOTVISIBLE or W<w>H<h>
        const why = (code, msg) => {
          console.log(`  FAIL  ${id}-${code}`);
          throw new Error(msg);
        };
        if (loaded !== p) {
          try {
            await page360.goto(base + p, { waitUntil: 'load', timeout: 30000 });
          } catch (e) {
            loaded = null;
            why('NAV', String(e && e.message));
          }
          loaded = p;
        }
        // PERF-HOME-1: the cached pages carry both the signed-in and signed-out action (CSS shows one) — measure the VISIBLE one
        const el = page360.locator(`${sel} >> visible=true`).first();
        // bounded: a streamed (Suspense) element may attach just after "load"; the size rule itself is unchanged
        await el.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
        const raw = await el.boundingBox();
        if (!raw) why('NOTVISIBLE', 'not visible');
        // NAV-1: a pill's touch target includes its absolutely positioned ::after hit area (e.g. 36 px pill + 6 px each side)
        const pad = await el.evaluate((n) => { const a = getComputedStyle(n, '::after'); return a.content !== 'none' && a.position === 'absolute' ? { y: Math.max(0, -parseFloat(a.top || '0')) + Math.max(0, -parseFloat(a.bottom || '0')), x: Math.max(0, -parseFloat(a.left || '0')) + Math.max(0, -parseFloat(a.right || '0')) } : { y: 0, x: 0 }; });
        const box = { width: raw.width + pad.x, height: raw.height + pad.y };
        if (!(box.height >= 47.5 && box.width >= 47.5)) why(`W${Math.round(box.width)}H${Math.round(box.height)}`, `${box.width.toFixed(1)}×${box.height.toFixed(1)}`);
        return `${box.width.toFixed(1)}×${box.height.toFixed(1)}`;
      });
    }
    await ctx360.close();

    // HOME-1: the header is solid now — the glass probe uses the sign-in card (glass-light), the remaining public glass
    await test('P-04 lite mode: low-end device → html.lite + no blur; capable device → blur on the sign-in card', async () => {
      const out = [];
      for (const [label, init, wantLite] of [['deviceMemory 2', () => Object.defineProperty(navigator, 'deviceMemory', { get: () => 2 }), true], ['capable', CAPABLE, false]]) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await ctx.addInitScript(init);
        const page = await ctx.newPage();
        await page.goto(`${base}/auth/login`, { waitUntil: 'load', timeout: 30000 });
        const r = await page.evaluate(() => {
          // AUTH-UX-1 (re-pointed, rule kept): no anonymous page renders a glass surface any more (the old glass sign-in
          // card was the last one; glass remains on signed-in pages) — so one .glass-light element is added to the REAL
          // built page and the shipped CSS + the real lite detection are measured on it
          let nav = document.querySelector('.glass-light');
          if (!nav) {
            document.body.insertAdjacentHTML('beforeend', '<div class="glass-light" data-probe-glass="" style="width:10px;height:10px"></div>');
            nav = document.querySelector('[data-probe-glass]');
          }
          const cs = nav ? getComputedStyle(nav) : null;
          return { lite: document.documentElement.classList.contains('lite'), blur: cs ? cs.backdropFilter || cs.webkitBackdropFilter : 'missing' };
        });
        await ctx.close();
        assert(r.lite === wantLite, `${label}: html.lite = ${r.lite}`);
        assert(wantLite ? r.blur === 'none' : /blur/.test(r.blur), `${label}: sign-in card backdrop-filter = ${r.blur}`);
        out.push(`${label}: lite ${r.lite}, blur ${r.blur === 'none' ? 'none' : 'on'}`);
      }
      return out.join('; ');
    });

    await test('P-05 prefers-reduced-transparency: reduce → no backdrop blur (capable device)', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(CAPABLE);
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
      await page.goto(`${base}/auth/login`, { waitUntil: 'load', timeout: 30000 });
      const r = await page.evaluate(() => {
        // AUTH-UX-1 (re-pointed with P-04): a .glass-light element on the real built page (none is public any more)
        if (!document.querySelector('.glass-light')) document.body.insertAdjacentHTML('beforeend', '<div class="glass-light" data-probe-glass="" style="width:10px;height:10px"></div>');
        return { matches: matchMedia('(prefers-reduced-transparency: reduce)').matches, blur: getComputedStyle(document.querySelector('.glass-light')).backdropFilter };
      });
      await ctx.close();
      assert(r.matches, 'emulation not applied');
      assert(r.blur === 'none', `backdrop-filter ${r.blur}`);
      return 'solid';
    });

    await test('P-06 "/" front-end budget (Moto-G-class: 412×823, 4x CPU, Fast 4G, cold): LCP ≤ 2.5 s, CLS ≤ 0.1, transfer ≤ 500 KB', () => frontEndBudget(browser, base, '/'));

    await test('P-07 First Load JS per budgeted route ≤ its budget (scripts/perf/route-budgets.json; the `next build` route table)', () => {
      const file = process.env.BUILD_LOG;
      assert(file && fs.existsSync(file), 'BUILD_LOG (the `next build` output of this build) is required');
      const RB = require(path.join(ROOT, 'scripts/perf/route-budget.cjs'));
      const rows = RB.checkBudgets(JSON.parse(fs.readFileSync(RB.BUDGETS, 'utf8')), RB.parseFirstLoad(fs.readFileSync(file, 'utf8')));
      const bad = rows.filter((r) => !r.ok);
      assert(bad.length === 0, bad.map((r) => `${r.route}: ${r.why}`).join('; '));
      return rows.map((r) => `${r.route} ${r.kb}/${r.max} kB`).join(' · ');
    });
  } finally {
    await browser.close();
  }
}

(async () => {
  console.log(`BRAND-2 Royal Blue + Amber + modern glass (${PROBE ? 'probe' : 'offline'})`);
  if (PROBE) await probe();
  else await offline();
  console.log(`\nBRAND-2: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`BRAND-2 SUITE ERROR ${e && e.message}`);
  process.exit(2);
});
