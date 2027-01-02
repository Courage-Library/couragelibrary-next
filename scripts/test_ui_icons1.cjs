#!/usr/bin/env node
/**
 * UI-ICONS-1 gate — Lucide only, one twins file, 16 / 20 / 24 px (owner decision 202, 31 Dec 2026; lane UI-0b ICONS,
 * owner D1–D7 approved 1 Jan 2027). Offline, source only (no network, no DB). Replaces BRAND-ICONS-1 (retired).
 *   IC-1 Lucide only: no other icon package in package.json or in any import under app / components / lib
 *   IC-2 the custom brand icons are retired: no brand icon component, data module, generator, class or import left
 *   IC-3 the twins file: exactly the 8 approved twins, every part = the installed lucide-react icon (same elements, same
 *        paths / rects), a server module (no "use client", no hooks), and nothing else draws a twin
 *   IC-4 the student shell (rendered for real): every nav icon is its Lucide twin — phone bar 24, sidebar 20, avatar sheet
 *        20 — on each of the 4 tabs exactly the current tab's twin sits under aria-current; account icons 20; no brand icon
 *   IC-5 the active style (app/nav-student.css, route-level): twin in Space Blue, body filled, inner strokes in the surface
 *        colour; the pop = scale .82 → 1, 220 ms, --ease-standard, ONLY under prefers-reduced-motion: no-preference; the
 *        root stylesheets (globals / nav / footer) hold no twin or brand-icon rule; shell utility icons at 2 px
 *   IC-6 the <Icon> wrapper: Lucide's own 2 px stroke, default 20 px, aria-hidden
 *   IC-7 the exam console is untouched (UI-2): the exam files' icon imports / lines keep their fingerprints (moved here
 *        from BRAND-ICONS-1 B-7, same hashes) and use no shared icon component
 *   IC-8 ratchets (owner D2): icon uses not 16 / 20 / 24 px ≤ OFF_SIZE_MAX, hand-drawn inline SVG icons ≤ HAND_DRAWN_MAX — both
 *        ceilings only go down (the area-by-area sweep is backlog lane UI-0c). ROUTE-HEADROOM-1: icons imported from the
 *        server Lucide file are counted like lucide-react imports
 *   IC-9 negative controls
 *   IC-10 (ROUTE-HEADROOM-1, owner D3 2 Jan 2027, allowed under decision 202) the server Lucide file
 *        components/icons/server-lucide.ts: a plain module (no "use client", no hooks, no lucide-react import — that
 *        import would bring Lucide's client Icon back), every export is a lucide-react icon of the same name, and each
 *        renders byte-identical HTML to the INSTALLED lucide-react icon (react-dom/server, the prop sets the repo uses).
 *        A lucide-react upgrade that changes a drawing fails here until the copy is refreshed.
 * Run: node scripts/test_ui_icons1.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, read, loadTs, render, h, runner, assert, mut, controls, walk } = require('./lib/ui0-harness.cjs');

const R = runner('UI-ICONS-1 — Lucide only, one twins file, nav twins with the option B active state, sizes 16/20/24');

// owner D2 + named OK (1 Jan 2027): ceilings that only go down, set to the counts measured after UI-0b (this rule:
// 398 / 87 on main a9e13b50, 393 / 85 after UI-0b); lower them as the UI-0c sweep lands
const OFF_SIZE_MAX = 393;
const HAND_DRAWN_MAX = 85;

const TWINS_REL = 'components/icons/solid-twins.tsx';
const SS_REL = 'components/nav/student-shell.tsx';
const SN_REL = 'lib/nav/student-nav.ts';
const ICON_REL = 'components/icons/icon.tsx';
const CSS_REL = 'app/nav-student.css';
const ROOT_CSS = ['app/globals.css', 'app/nav.css', 'app/footer.css'];
const SRC = { twins: read(TWINS_REL), ss: read(SS_REL), sn: read(SN_REL), icon: read(ICON_REL), css: read(CSS_REL), pkg: read('package.json') };

// every source file the icon rules cover, with optional in-memory overrides / additions (negative controls)
const CODE_FILES = [...walk('app', /\.(tsx?|jsx?)$/), ...walk('components', /\.(tsx?|jsx?)$/), ...walk('lib', /\.(tsx?|jsx?|cjs|mjs)$/)];
function files(over = {}) {
  const out = new Map();
  for (const f of CODE_FILES) out.set(f, Object.prototype.hasOwnProperty.call(over, f) ? over[f] : read(f));
  for (const [f, s] of Object.entries(over)) if (/^(app|components|lib)\//.test(f)) out.set(f, s);
  for (const [f, s] of out) if (s === null) out.delete(f);
  return out;
}
const importsOf = (s) => [...s.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)|import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] || m[2] || m[3]);

// ------------------------------------------------------------------ IC-1
const OTHER_ICON_PKG = /^(react-icons|@heroicons\/|heroicons|@radix-ui\/react-icons|@tabler\/icons|phosphor-react|@phosphor-icons\/|react-feather|feather-icons|@mui\/icons-material|@iconify|iconify|@fortawesome\/|font-awesome|lucide$|lucide-static|lucide-react\/|@lucide\/|react-bootstrap-icons|bootstrap-icons|ionicons|@ionic\/icons|remixicon|@remixicon\/|@material-symbols|material-icons|@mdi\/|simple-icons|@hugeicons\/|@iconscout\/)/;
function checkLucideOnly(over = {}) {
  const pkg = JSON.parse(over['package.json'] ?? SRC.pkg);
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies });
  const badDeps = deps.filter((d) => OTHER_ICON_PKG.test(d) || (/icon/i.test(d) && d !== 'lucide-react'));
  assert(badDeps.length === 0, `package.json: other icon package(s) ${badDeps.join(', ')}`);
  assert(deps.includes('lucide-react'), 'package.json: lucide-react missing');
  const bad = [];
  for (const [f, s] of files(over)) for (const id of importsOf(s)) if (!id.startsWith('@/') && !id.startsWith('.') && (OTHER_ICON_PKG.test(id) || (/icon/i.test(id) && id !== 'lucide-react'))) bad.push(`${f} → ${id}`);
  assert(bad.length === 0, `non-Lucide icon import(s): ${bad.slice(0, 8).join(' | ')}`);
  return `${CODE_FILES.length} files: icon imports are lucide-react only`;
}
R.test('IC-1 Lucide only (package.json + every import)', () => checkLucideOnly());

// ------------------------------------------------------------------ IC-2
const RETIRED_FILES = ['components/icons/brand-icon.tsx', 'components/icons/brand-icon-static.tsx', 'lib/icons/brand-icon-data.ts', 'scripts/gen-brand-icons.cjs', 'app/(result-fixture)/dev/brand-icons-fixture/page.fixture.tsx'];
function checkRetired(over = {}) {
  const exists = (f) => (Object.prototype.hasOwnProperty.call(over, f) ? over[f] !== null : fs.existsSync(path.join(ROOT, f)));
  const left = RETIRED_FILES.filter(exists);
  assert(left.length === 0, `retired brand-icon file(s) back: ${left.join(', ')}`);
  const bad = [];
  for (const [f, s] of files(over)) {
    if (/\bBrandIcon(Static)?\b|BRAND_ICONS\b|data-brand-icon|["']@\/(components\/icons\/brand-icon|lib\/icons\/brand-icon-data)|\bcl-bi(__|\b)/.test(s)) bad.push(f);
  }
  for (const f of [...ROOT_CSS, CSS_REL]) if (/\.cl-bi\b|cl-bi-fill/.test(over[f] ?? read(f))) bad.push(f);
  assert(bad.length === 0, `brand-icon use left in ${bad.join(', ')}`);
  return `${RETIRED_FILES.length} retired files absent; no brand-icon component, class or import`;
}
R.test('IC-2 the custom brand nav icons are retired', () => checkRetired());

// ------------------------------------------------------------------ IC-3
const TWIN_NAMES = ['house', 'square-pen', 'clipboard-check', 'book-open', 'newspaper', 'archive', 'bookmark', 'flame'];
function lucideNode(name) {
  const f = path.join(ROOT, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons', `${name}.mjs`);
  const s = fs.readFileSync(f, 'utf8');
  const m = s.match(/const __iconNode = (\[[\s\S]*?\n\]);/);
  assert(m, `lucide-react ${name}: icon node not found`);
  // the package's own literal (a local, installed dependency) — data only
  const node = Function(`"use strict"; return (${m[1]});`)();
  return node.map(([tag, attrs]) => {
    const { key, ...rest } = attrs;
    return `${tag} ${Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join(' ')}`;
  });
}
function checkTwins(src = SRC.twins, over = {}) {
  assert(!/^\s*["']use client["']/m.test(src), 'the twins file is a client module');
  assert(!/\buse(State|Effect|Id|Ref|Memo|Callback|Context|LayoutEffect)\b/.test(src), 'the twins file uses React hooks');
  const M = loadTs(TWINS_REL, src);
  const names = Object.keys(M.TWINS);
  assert(JSON.stringify(names) === JSON.stringify(TWIN_NAMES), `twins = ${names.join(', ')} (approved: ${TWIN_NAMES.join(', ')})`);
  let parts = 0;
  for (const n of TWIN_NAMES) {
    const mine = M.TWINS[n].map((p) => {
      const { kind, hole, ...rest } = p;
      return `${kind} ${Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join(' ')}`;
    });
    const want = lucideNode(n);
    assert(JSON.stringify([...mine].sort()) === JSON.stringify([...want].sort()), `twin ${n} ≠ lucide-react ${n}:\n  twin   ${mine.join(' | ')}\n  lucide ${want.join(' | ')}`);
    // body parts come first (holes paint over the fill); every twin has a body
    const kinds = M.TWINS[n].map((p) => (p.hole ? 'h' : 'b')).join('');
    assert(/^b+h*$/.test(kinds), `twin ${n}: body parts must come before holes (${kinds})`);
    parts += mine.length;
  }
  // the rendered twin: outline by default, Lucide's stroke attributes, decorative; solid = filled body + surface holes
  const out = render(h(M.TwinIcon, { name: 'newspaper', size: 24 }));
  assert(/^<svg class="cl-tw" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" data-twin="newspaper">/.test(out), `twin markup: ${out.slice(0, 220)}`);
  assert(!/fill="currentColor"/.test(out), 'an outline twin carries a fill');
  const on = render(h(M.TwinIcon, { name: 'bookmark', size: 20, solid: true }));
  assert(/class="cl-tw cl-tw--on"/.test(on) && /<path class="cl-tw__b" d="[^"]+" fill="currentColor"><\/path>/.test(on), `solid state twin: ${on.slice(0, 260)}`);
  // nothing else draws a twin
  const others = [];
  for (const [f, s] of files(over)) if (f !== TWINS_REL && /cl-tw__[bh]|data-twin|\bTWINS\b\s*[:=]/.test(s)) others.push(f);
  assert(others.length === 0, `twin drawn outside the twins file: ${others.join(', ')}`);
  return `${TWIN_NAMES.length} twins, ${parts} parts = lucide-react ${require(path.join(ROOT, 'node_modules/lucide-react/package.json')).version}; server module; one file`;
}
R.test('IC-3 one twins file: the 8 approved twins, drawn from Lucide\'s own paths', () => checkTwins());

// ------------------------------------------------------------------ IC-4
const L = loadTs('content/nav/labels.ts');
function renderShell(pathname, o = {}) {
  const SN = loadTs(SN_REL, o.sn ?? SRC.sn);
  const stubs = { '@/app/(site)/auth/actions': { logoutAction: async () => {} }, './student-nav-enhancer': { StudentNavEnhancer: () => null }, '@/lib/nav/student-nav': SN };
  if (o.twins) stubs['@/components/icons/solid-twins'] = loadTs(TWINS_REL, o.twins);
  const SS = loadTs(SS_REL, o.ss ?? SRC.ss, stubs);
  const props = { t: L.NAV_EN, account: { name: 'Asha Verma', isStaff: true, profile: true, settings: true }, flags: { practice: true, payments: true }, paywall: Promise.resolve(false), pathname, footer: h('footer', null, 'f'), children: h('h1', null, 'Page') };
  return render(h(SS.StudentShell, props));
}
const between = (html, start, end) => {
  const i = html.indexOf(start);
  assert(i >= 0, `missing ${start}`);
  const j = html.indexOf(end, i);
  return html.slice(i, j < 0 ? undefined : j);
};
const NAV = { home: 'house', practice: 'square-pen', mocks: 'clipboard-check', learn: 'book-open', currentAffairs: 'newspaper', mistakeVault: 'archive' };
const links = (html, cls) => [...html.matchAll(new RegExp(`<a ([^>]*class="${cls}"[^>]*)>([\\s\\S]*?)</a>`, 'g'))].map((m) => ({ attrs: m[1], body: m[2], key: (m[1].match(/data-student-key="([a-zA-Z]+)"/) || [])[1] }));
const twinOf = (body) => {
  const m = body.match(/^<svg class="cl-tw" width="(\d+)" height="(\d+)"[^>]*data-twin="([a-z-]+)"/);
  return m ? { w: m[1], hh: m[2], name: m[3] } : null;
};
function checkShell(o = {}) {
  const tabsSeen = [];
  for (const [p, key] of [['/dashboard', 'home'], ['/practice', 'practice'], ['/mock-tests', 'mocks'], ['/learn', 'learn']]) {
    const html = renderShell(p, o);
    assert(!/data-brand-icon|cl-bi/.test(html), `${p}: a brand icon in the shell`);
    const bar = links(between(html, 'data-student-bar=""', '</nav>'), 'cl-ss__tab');
    assert(bar.map((t) => t.key).join(',') === 'home,practice,mocks,learn', `${p}: bar = ${bar.map((t) => t.key).join(',')}`);
    for (const t of bar) {
      const tw = twinOf(t.body);
      assert(tw && tw.name === NAV[t.key] && tw.w === '24' && tw.hh === '24', `${p}: bar tab ${t.key} icon = ${t.body.slice(0, 120)}`);
    }
    const cur = bar.filter((t) => /aria-current="page"/.test(t.attrs)).map((t) => t.key);
    assert(cur.join(',') === key, `${p}: current bar tab(s) = ${cur.join(',') || 'none'} (want ${key})`);
    tabsSeen.push(`${key}→${NAV[key]}`);
    const side = links(between(html, 'class="cl-ss__nav"', '</nav>'), 'cl-ss__it');
    assert(side.length >= 6, `${p}: sidebar items = ${side.length}`);
    for (const t of side) {
      const tw = twinOf(t.body);
      assert(tw && tw.name === NAV[t.key] && tw.w === '20', `${p}: sidebar ${t.key} icon = ${t.body.slice(0, 120)}`);
    }
    assert(side.filter((t) => /aria-current="page"/.test(t.attrs)).map((t) => t.key).join(',') === key, `${p}: sidebar current ≠ ${key}`);
    const sheet = [...html.matchAll(/<li class="cl-ss__sheet-only"><a ([^>]*class="cl-ss__mi"[^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ key: (m[1].match(/data-student-key="([a-zA-Z]+)"/) || [])[1], body: m[2] })).filter((x) => x.key);
    assert(sheet.map((x) => x.key).join(',') === 'currentAffairs,mistakeVault', `${p}: sheet nav links = ${sheet.map((x) => x.key).join(',')}`);
    for (const x of sheet) {
      const tw = twinOf(x.body);
      assert(tw && tw.name === NAV[x.key] && tw.w === '20', `${p}: sheet ${x.key} icon = ${x.body.slice(0, 120)}`);
    }
    // account items + sign out: Lucide via <Icon> at 20 px
    // UI-1 TODAY avatar drawer (owner 1 Jan 2027): no Profile row (the name row is the Profile link) — 4 account rows here
    const acct = [...html.matchAll(/data-account-item="(settings|help|billing|admin)"[^>]*>(<svg[^>]*>)/g)];
    assert(acct.length >= 4 && !/data-account-item="profile"/.test(html), `${p}: account item icons = ${acct.length}`);
    for (const [, k, svg] of acct) assert(/width="20" height="20"/.test(svg) && /stroke-width="2"/.test(svg) && /data-icon=""/.test(svg), `${p}: account ${k} icon ${svg}`);
    const out = between(html, 'data-sign-out=""', '</button>');
    assert(/<svg[^>]*width="20" height="20"[^>]*stroke-width="2"/.test(out), `${p}: sign-out icon not 20 px / 2 px`);
  }
  return `4 tabs current in turn (${tabsSeen.join(', ')}); bar 24, sidebar + sheet + account 20`;
}
R.test('IC-4 the rendered shell: Lucide twins on every nav item, the current tab\'s twin under aria-current', () => checkShell());

// ------------------------------------------------------------------ IC-5
function mediaBlocks(css, query) {
  const out = [];
  let i = 0;
  while ((i = css.indexOf(`@media ${query}`, i)) >= 0) {
    const open = css.indexOf('{', i);
    let depth = 0;
    let j = open;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    out.push([i, j]);
    i = j;
  }
  return out;
}
const rule = (css, sel) => {
  const re = new RegExp(`(^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
  const m = css.match(re);
  return m ? m[2] : null;
};
function checkCss(css = SRC.css, over = {}) {
  const active = rule(css, '[aria-current="page"] > .cl-tw');
  assert(active && /color:\s*var\(--color-cl-blue\);/.test(active), `active twin colour: ${active}`);
  assert(/fill:\s*currentColor;/.test(rule(css, '[aria-current="page"] > .cl-tw .cl-tw__b') || ''), 'the current twin\'s body is not filled');
  assert(/stroke:\s*var\(--cl-tw-hole, var\(--color-cl-white\)\);/.test(rule(css, '[aria-current="page"] > .cl-tw .cl-tw__h') || ''), 'the current twin\'s inner strokes are not the surface colour');
  assert(/\n\.cl-ss__it\[aria-current="page"\]\s*\{\s*--cl-tw-hole:\s*var\(--color-cl-blue-tint\);\s*\}/.test(css),'the sidebar\'s current item: inner strokes not on the blue tint');
  // the pop: keyframes .82 → 1, used only inside the no-preference block, 220 ms, --ease-standard
  const kf = css.match(/@keyframes cl-tw-pop\s*\{\s*from\s*\{\s*transform:\s*scale\(([\d.]+)\);\s*\}\s*to\s*\{\s*transform:\s*scale\(([\d.]+)\);\s*\}\s*\}/);
  assert(kf && Number(kf[1]) === 0.82 && Number(kf[2]) === 1, `pop keyframes: ${kf ? kf[0] : 'missing'}`);
  const uses = [...css.matchAll(/animation:\s*cl-tw-pop\b[^;]*;/g)];
  assert(uses.length === 1 && /animation:\s*cl-tw-pop 220ms var\(--ease-standard\);/.test(uses[0][0]), `pop animation: ${uses.map((u) => u[0]).join(' | ') || 'none'}`);
  const np = mediaBlocks(css, '(prefers-reduced-motion: no-preference)');
  assert(np.some(([a, b]) => uses[0].index > a && uses[0].index < b), 'the pop runs outside @media (prefers-reduced-motion: no-preference)');
  for (const [a, b] of mediaBlocks(css, '(prefers-reduced-motion: reduce)')) assert(!/cl-tw-pop/.test(css.slice(a, b)), 'the pop runs under reduced motion');
  assert(/stroke-width:\s*2;/.test(rule(css, '.cl-ss__ic') || ''), 'shell utility icons are not at Lucide\'s 2 px stroke');
  assert(!/\.cl-ss__ic--sm\b/.test(css), 'the 18 px utility icon size is back');
  for (const f of ROOT_CSS) assert(!/\.cl-tw\b|cl-tw-pop|\.cl-bi\b/.test(over[f] ?? read(f)), `${f}: a twin / brand-icon rule in the root stylesheet`);
  return 'Space Blue solid twin, surface holes, pop .82→1 220 ms --ease-standard only without reduced motion; route-level CSS';
}
R.test('IC-5 the active style: solid twin + pop, reduced motion respected, route-level CSS only', () => checkCss());

// ------------------------------------------------------------------ IC-6
function checkIcon(src = SRC.icon) {
  assert(/<Glyph size=\{size\} strokeWidth=\{2\} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"/.test(src), 'the <Icon> wrapper: not Lucide\'s 2 px stroke / round caps / aria-hidden');
  assert(/export function Icon\(\{ icon: Glyph, size = 20, className \}: IconProps\)/.test(src), 'the <Icon> wrapper default size is not 20');
  assert(!/^\s*["']use client["']/m.test(src), 'the <Icon> wrapper is a client module');
  return 'stroke 2, round, default 20, aria-hidden, server';
}
R.test('IC-6 the <Icon> wrapper: Lucide defaults, 20 px', () => checkIcon());

// ------------------------------------------------------------------ IC-7
const EXAM_FILES = ['app/(exam)/mock-tests/[id]/take/player-client.tsx', 'components/assessment/question-options.tsx', 'components/assessment/question-renderer.tsx', 'components/assessment/question-palette.tsx', 'components/assessment/assessment-timer.tsx', 'components/assessment/submit-dialog.tsx', 'components/assessment/instructions-modal.tsx', 'components/live-test/live-test-player-client.tsx', 'components/questions/question-image.tsx'];
// moved unchanged from BRAND-ICONS-1 B-7 (UI-2 baseline, owner D1/D2/D10 31 Dec 2026)
const EXAM_BASELINE = {
  'app/(exam)/mock-tests/[id]/take/player-client.tsx': 'b9dccedbe8128f59', // 14 Lucide · 19 icon lines
  'components/assessment/question-options.tsx': 'de27b4e086116f91', // 1 Lucide · 1 icon lines
  'components/assessment/question-renderer.tsx': '5178e3bb3cca73fc', // 1 Lucide · 1 icon lines
  'components/questions/question-image.tsx': '1e8590a0179ccb7a', // 1 Lucide · 2 icon lines
  'components/assessment/question-palette.tsx': '01ba4719c80b6fe9', // 0 Lucide · 0 icon lines
  'components/assessment/assessment-timer.tsx': '01ba4719c80b6fe9', // 0 Lucide · 0 icon lines
  'components/assessment/submit-dialog.tsx': '21f7f5f311affbcb', // 1 Lucide · 1 icon lines
  'components/assessment/instructions-modal.tsx': '01ba4719c80b6fe9', // 0 Lucide · 0 icon lines
  'components/live-test/live-test-player-client.tsx': '682949681fe1796d', // 11 Lucide · 13 icon lines
};
function examFingerprint(src) {
  const imp = (src.match(/import\s*\{[^}]*\}\s*from\s*"lucide-react";/g) || []).join('\n');
  const names = imp.replace(/^import|from\s*"lucide-react";/g, '').match(/\b[A-Z][A-Za-z0-9]*\b/g) || [];
  const lines = src.split('\n').filter((l) => /<svg\b/.test(l) || names.some((n) => new RegExp(`<${n}\\b`).test(l))).map((l) => l.trim());
  return { hash: crypto.createHash('sha256').update(`${imp}\n${lines.join('\n')}`).digest('hex').slice(0, 16), lines: lines.length };
}
function checkExam(over = {}) {
  let n = 0;
  for (const f of EXAM_FILES) {
    const s = over[f] ?? read(f);
    assert(EXAM_BASELINE[f] === examFingerprint(s).hash, `${f}: exam icon imports / lines changed (${examFingerprint(s).hash})`);
    assert(!/@\/components\/icons\//.test(s), `${f}: the exam screen uses a shared icon component`);
    n += examFingerprint(s).lines;
  }
  return `${EXAM_FILES.length} exam files · ${n} icon lines unchanged`;
}
R.test('IC-7 the exam console keeps its icons (UI-2)', () => checkExam());

// ------------------------------------------------------------------ IC-8
const TW = { 2: 8, 2.5: 10, 3: 12, 3.5: 14, 4: 16, 4.5: 18, 5: 20, 6: 24, 7: 28, 8: 32, 9: 36, 10: 40, 11: 44, 12: 48, 14: 56, 16: 64 };
/** every Lucide / <Icon> JSX use whose size is not 16 / 20 / 24 px (size prop, or Tailwind h- / w- / size-) */
function offSizeUses(s) {
  const names = new Set();
  // ROUTE-HEADROOM-1: the server Lucide file's icons are the same Lucide icons, counted the same way
  for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](?:lucide-react|@\/components\/icons\/server-lucide)["']/g)) {
    for (const part of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      if (part.startsWith('type ')) continue;
      const [a, b] = part.split(/\s+as\s+/);
      names.add((b || a).trim());
    }
  }
  names.delete('LucideIcon');
  names.delete('LucideProps');
  // TwinIcon is left out: its size prop is typed 16 | 20 | 24 (TypeScript enforces it)
  const tags = [...names, 'Icon'];
  const out = [];
  for (const m of s.matchAll(new RegExp(`<(${tags.join('|')})(\\s[^>]*?)?/?>`, 'gs'))) {
    const [, tag, attrs = ''] = m;
    if (tag === 'Icon' && !/icon=\{/.test(attrs)) continue;
    const cls = attrs.match(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}]*)\})/);
    const c = cls ? cls[1] || cls[2] || cls[3] || '' : '';
    const hw = [...c.matchAll(/(?:^|[\s"'`:])(?:size|h|w)-(\d+(?:\.\d+)?|\[[^\]]+\])(?=[\s"'`]|$)/g)].map((x) => x[1]);
    let px;
    if (hw.length) px = [...new Set(hw.map((v) => (v.startsWith('[') ? v : String(TW[v] ?? v))))].join('/');
    else {
      const sz = attrs.match(/\bsize=\{([^}]+)\}|\bsize="(\d+)"/);
      px = sz ? (sz[1] || sz[2]).trim() : tag === 'Icon' ? '20' : '24';
    }
    if (!/^(16|20|24)$/.test(px)) out.push(`${tag} ${px}`);
  }
  return out;
}
// illustrations / charts / logos with their own approved designs (rule 5) — not icons
const SVG_EXEMPT = new Set(['components/avatar/courage-avatar.tsx', 'components/onboarding/veer.tsx', 'components/coins/coin.tsx', 'components/coins/coin-large.tsx', 'components/ui/progress.tsx', 'components/assessment/candidate-security-watermark.tsx', 'components/auth/auth-carousel.tsx', 'app/(site)/admin/_dashboard/dashboard-view.tsx', 'components/admin/questions/review-polish.tsx', 'components/footer/social-icon.tsx', TWINS_REL]);
const handDrawn = (f, s) => (SVG_EXEMPT.has(f) || !/\.(tsx|jsx)$/.test(f) ? 0 : (s.match(/<svg\b/g) || []).length);
function checkRatchets(over = {}) {
  let off = 0;
  let hand = 0;
  const offFiles = new Set();
  for (const [f, s] of files(over)) {
    if (!/\.(tsx|jsx)$/.test(f)) continue;
    const u = offSizeUses(s);
    off += u.length;
    if (u.length) offFiles.add(f);
    hand += handDrawn(f, s);
  }
  assert(off <= OFF_SIZE_MAX, `icon uses not 16 / 20 / 24 px: ${off} > ceiling ${OFF_SIZE_MAX} (the ceiling only goes down; fix the sizes, lane UI-0c)`);
  assert(hand <= HAND_DRAWN_MAX, `hand-drawn inline SVG icons: ${hand} > ceiling ${HAND_DRAWN_MAX} (use Lucide; the ceiling only goes down)`);
  return `off-size ${off} of ≤ ${OFF_SIZE_MAX} (${offFiles.size} files) · hand-drawn SVG ${hand} of ≤ ${HAND_DRAWN_MAX}`;
}
// node scripts/test_ui_icons1.cjs --counts-at <git ref>: the two ratchet counts of that commit (same rules, for UI-0c)
if (process.argv.includes('--counts-at')) {
  const { execFileSync } = require('child_process');
  const ref = process.argv[process.argv.indexOf('--counts-at') + 1];
  const list = execFileSync('git', ['ls-tree', '-r', '--name-only', ref, 'app', 'components', 'lib'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => /\.(tsx|jsx)$/.test(f));
  let off = 0;
  let hand = 0;
  for (const f of list) {
    const s = execFileSync('git', ['show', `${ref}:${f}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
    off += offSizeUses(s).length;
    hand += handDrawn(f, s);
  }
  console.log(`${ref}: off-size ${off} · hand-drawn SVG ${hand} (${list.length} files)`);
  process.exit(0);
}
R.test('IC-8 ratchets: off-size icons and hand-drawn SVG icons never grow', () => checkRatchets());

// ------------------------------------------------------------------ IC-10 (ROUTE-HEADROOM-1)
const SERVER_LUCIDE_REL = 'components/icons/server-lucide.ts';
// the prop sets the server pages use (aria-hidden + a size class, with / without colour classes), plus the edge cases of
// Lucide's own rules (no props → aria-hidden added; an aria / role prop → none added; a duplicate "lucide" class)
const SL_PROPS = [{}, { className: 'size-5' }, { 'aria-hidden': 'true', className: 'size-5 shrink-0' }, { 'aria-hidden': 'true', className: 'size-3' }, { 'aria-hidden': 'true', className: 'size-6 text-fg-secondary' }, { role: 'img', 'aria-label': 'Done' }, { className: 'lucide' }, { className: '  ' }, { focusable: 'false', 'data-icon': '' }];
function checkServerLucide(src = read(SERVER_LUCIDE_REL)) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert(!/["']use client["']/.test(code), 'the server Lucide file is a client module ("use client")');
  assert(!/\buse[A-Z]\w*\(/.test(code), 'the server Lucide file uses a hook');
  assert(!/from\s*["']lucide-react/.test(code), 'the server Lucide file imports lucide-react (that brings Lucide\'s client Icon back)');
  // client bundles reach the file through ui/badge + ui/progress: each icon call is marked pure, so unused icons drop out
  const unmarked = [...src.matchAll(/^export const (\w+) = (?!\/\*#__PURE__\*\/ icon\()/gm)].map((m) => m[1]);
  assert(unmarked.length === 0, `server Lucide icons without /*#__PURE__*/ (a client bundle would keep every icon): ${unmarked.join(', ')}`);
  const L = require(path.join(ROOT, 'node_modules', 'lucide-react'));
  const M = loadTs(SERVER_LUCIDE_REL, src);
  const names = Object.keys(M).filter((k) => typeof M[k] === 'function');
  assert(names.length >= 13, `server Lucide exports ${names.length} icons (expected the 13 of ROUTE-HEADROOM-1 or more)`);
  const diffs = [];
  for (const n of names) {
    assert(typeof L[n] === 'object' || typeof L[n] === 'function', `server Lucide ${n}: no lucide-react icon of that name`);
    for (const p of SL_PROPS) {
      const mine = render(h(M[n], p));
      const want = render(h(L[n], p));
      if (mine !== want) diffs.push(`${n} ${JSON.stringify(p)}\n  server ${mine.slice(0, 300)}\n  lucide ${want.slice(0, 300)}`);
    }
  }
  assert(diffs.length === 0, `server Lucide ≠ installed lucide-react:\n${diffs.slice(0, 3).join('\n')}`);
  return `${names.length} icons × ${SL_PROPS.length} prop sets = lucide-react ${require(path.join(ROOT, 'node_modules/lucide-react/package.json')).version}, byte-identical; plain module`;
}
R.test('IC-10 the server Lucide file draws the installed lucide-react icons, byte-identical (ROUTE-HEADROOM-1)', () => checkServerLucide());

// ------------------------------------------------------------------ IC-9
R.test('IC-9 negative controls: each broken variant is caught', () =>
  controls([
    ['react-icons imported', () => checkLucideOnly({ 'components/nav/extra.tsx': 'import { FaHome } from "react-icons/fa";\nexport const X = FaHome;' })],
    ['heroicons dependency', () => checkLucideOnly({ 'package.json': mut(SRC.pkg, '"lucide-react":', '"@heroicons/react": "^2.0.0",\n    "lucide-react":') })],
    ['lucide deep import', () => checkLucideOnly({ 'components/nav/extra.tsx': 'import House from "lucide-react/dist/esm/icons/house";\nexport const X = House;' })],
    ['BrandIcon back in the shell', () => checkRetired({ [SS_REL]: mut(SRC.ss, 'import { TwinIcon', 'import { BrandIcon } from "@/components/icons/brand-icon";\nimport { TwinIcon') })],
    ['brand icon data module back', () => checkRetired({ 'lib/icons/brand-icon-data.ts': 'export const BRAND_ICONS = {};' })],
    ['brand icon class in the root CSS', () => checkRetired({ 'app/globals.css': read('app/globals.css') + '\n.cl-bi { flex: none; }\n' })],
    ['twin path edited', () => checkTwins(mut(SRC.twins, 'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8', 'M15 21v-7a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v7'))],
    ['twin missing a Lucide part', () => checkTwins(mut(SRC.twins, '    { kind: "rect", x: "10", y: "6", width: "8", height: "4", rx: "1", hole: true },\n', ''))],
    ['a ninth twin', () => checkTwins(mut(SRC.twins, '  flame: [', '  star: [{ kind: "path", d: "M12 2z" }],\n  flame: ['))],
    ['hole before body', () => checkTwins(mut(SRC.twins, '    { kind: "path", d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" },\n    { kind: "path", d: "M10 12h4", hole: true },', '    { kind: "path", d: "M10 12h4", hole: true },\n    { kind: "path", d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" },'))],
    ['twins file made a client module', () => checkTwins('"use client";\n' + SRC.twins)],
    ['another file draws its own twin', () => checkTwins(SRC.twins, { 'components/dashboard/own-twin.tsx': 'export const A = () => <svg data-twin="house"><path className="cl-tw__b" d="M3 10z" /></svg>;' })],
    ['phone bar icon back to 22 px', () => checkShell({ ss: mut(SRC.ss, '<NavIcon icon={it.icon} size={24} />', '<NavIcon icon={it.icon} size={20} />') })],
    ['sidebar item as a plain Lucide icon', () => checkShell({ ss: mut(SRC.ss, '      <Link className="cl-ss__it" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key} title={it.label}>\n        <NavIcon icon={it.icon} size={20} />', '      <Link className="cl-ss__it" href={it.href} aria-current={current ? "page" : undefined} data-student-key={it.key} title={it.label}>\n        <Icon icon={ChartColumn} size={20} />') })],
    ['wrong twin for Mocks', () => checkShell({ ss: mut(SRC.ss, '  mocks: "clipboard-check",', '  mocks: "archive",') })],
    ['account icons back to 18 px', () => checkShell({ ss: mut(SRC.ss, '<Icon icon={Settings} size={20} className={c} />', '<Icon icon={Settings} size={18} className={c} />') })],
    ['pop outside the reduced-motion guard', () => checkCss(mut(SRC.css, '  [aria-current="page"] > .cl-tw {\n    animation: cl-tw-pop 220ms var(--ease-standard);\n  }\n', '') + '\n[aria-current="page"] > .cl-tw {\n  animation: cl-tw-pop 220ms var(--ease-standard);\n}\n')],
    ['pop from 0.9', () => checkCss(mut(SRC.css, 'transform: scale(0.82);', 'transform: scale(0.9);'))],
    ['pop 300 ms', () => checkCss(mut(SRC.css, 'animation: cl-tw-pop 220ms var(--ease-standard);', 'animation: cl-tw-pop 300ms var(--ease-standard);'))],
    ['active twin not Space Blue', () => checkCss(mut(SRC.css, '[aria-current="page"] > .cl-tw {\n  color: var(--color-cl-blue);', '[aria-current="page"] > .cl-tw {\n  color: var(--color-cl-blue-text);'))],
    ['active twin not filled', () => checkCss(mut(SRC.css, '[aria-current="page"] > .cl-tw .cl-tw__b {\n  fill: currentColor;', '[aria-current="page"] > .cl-tw .cl-tw__b {\n  fill: none;'))],
    ['twin rule in the root CSS', () => checkCss(SRC.css, { 'app/nav.css': read('app/nav.css') + '\n.cl-tw { flex: none; }\n' })],
    ['shell utility stroke 1.75', () => checkCss(mut(SRC.css, '  stroke-width: 2; /*', '  stroke-width: 1.75; /*'))],
    ['Icon wrapper stroke 1.75', () => checkIcon(mut(SRC.icon, 'strokeWidth={2}', 'strokeWidth={1.75}'))],
    ['Icon wrapper default 18', () => checkIcon(mut(SRC.icon, 'size = 20,', 'size = 18,'))],
    ['exam console icon changed', () => checkExam({ 'app/(exam)/mock-tests/[id]/take/player-client.tsx': read('app/(exam)/mock-tests/[id]/take/player-client.tsx').replace(/<Bookmark aria-hidden="true" className="size-5" \/>/, '<Bookmark aria-hidden="true" className="size-6" />') })],
    ['exam console uses the twins', () => checkExam({ 'components/assessment/submit-dialog.tsx': 'import { TwinIcon } from "@/components/icons/solid-twins";\n' + read('components/assessment/submit-dialog.tsx') })],
    ['one more off-size icon', () => checkRatchets({ 'components/dashboard/extra.tsx': 'import { Star } from "lucide-react";\n' + Array.from({ length: OFF_SIZE_MAX + 1 }, () => 'export const A = () => <Star className="h-3.5 w-3.5" />;').join('\n') })],
    ['one more hand-drawn icon', () => checkRatchets({ 'components/dashboard/extra.tsx': Array.from({ length: HAND_DRAWN_MAX + 1 }, () => 'export const A = () => <svg viewBox="0 0 24 24"><path d="M6 6l12 12" /></svg>;').join('\n') })],
    // ROUTE-HEADROOM-1
    ['off-size server Lucide uses not counted', () => checkRatchets({ 'components/dashboard/extra.tsx': 'import { Lock } from "@/components/icons/server-lucide";\n' + Array.from({ length: OFF_SIZE_MAX + 1 }, () => 'export const A = () => <Lock className="h-3.5 w-3.5" />;').join('\n') })],
    ['server Lucide path edited', () => checkServerLucide(mut(read(SERVER_LUCIDE_REL), '"M7 11V7a5 5 0 0 1 10 0v4"', '"M7 11V8a5 5 0 0 1 10 0v3"'))],
    ['server Lucide class rule changed', () => checkServerLucide(mut(read(SERVER_LUCIDE_REL), 'merge("lucide", merge(`lucide-${name}`, className))', '[`lucide lucide-${name}`, className].join(" ")'))],
    ['server Lucide always aria-hidden', () => checkServerLucide(mut(read(SERVER_LUCIDE_REL), '...(!hasA11y(rest) && { "aria-hidden": "true" })', '"aria-hidden": "true"'))],
    ['server Lucide icon not marked pure', () => checkServerLucide(mut(read(SERVER_LUCIDE_REL), 'export const Check = /*#__PURE__*/ icon(', 'export const Check = icon('))],
    ['server Lucide made a client module', () => checkServerLucide('"use client";\n' + read(SERVER_LUCIDE_REL))],
    ['server Lucide imports lucide-react', () => checkServerLucide(read(SERVER_LUCIDE_REL) + '\nexport { Star } from "lucide-react";\n')],
    ['server Lucide icon with a made-up name', () => checkServerLucide(mut(read(SERVER_LUCIDE_REL), 'export const X = /*#__PURE__*/ icon("x", "X",', 'export const Cross = /*#__PURE__*/ icon("x", "X",'))],
  ])
);

R.done('UI-ICONS-1');
