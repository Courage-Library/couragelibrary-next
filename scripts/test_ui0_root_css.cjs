#!/usr/bin/env node
/**
 * UI0-ROOT-CSS gate — the root CSS ratchet (UI-0 FOUNDATION, owner 31 Dec 2026: "root CSS must not grow; new styles go in
 * route-level CSS, not globals") — offline, source only (the bytes themselves are measured on the build by
 * ROUTE-JS-BUDGET, css:/layout).
 *   RC-1 the root layout loads exactly globals.css, nav.css and footer.css — nothing else (the student shell stylesheet is
 *        route-level now)
 *   RC-2 app/nav-student.css has exactly one importer: the student shell component
 *   RC-3 the shared student pieces style through their CSS Module only (*.module.css, never imported by the root layout),
 *        so they add no class to the root stylesheet
 *   RC-4 the ratchet: the css:/layout cap in scripts/ci/route-js-budget.json is at or below ROOT_CSS_MAX (lowered by UI-0
 *        to the measured size after the move; it only goes down — raising it is the owner's decision)
 *   RC-5 negative controls
 * Run: node scripts/test_ui0_root_css.cjs
 */
'use strict';
const { read, runner, assert, controls, walk } = require('./lib/ui0-harness.cjs');

// UI-0: the root stylesheet cap after the shell stylesheet left it (bytes gzip, measured on the server-checks build)
const ROOT_CSS_MAX = 40448; // measured 40,275 B on the UI-0 build (31 Dec 2026), was 41,463 B
const R = runner('UI0-ROOT-CSS — the root stylesheet ratchet (route-level CSS for the student shell and pieces)');

const cssImports = (src) => [...src.matchAll(/^import\s+["']([^"']+\.css)["'];?\s*$/gm)].map((m) => m[1]);

function checkRootLayout(src = read('app/layout.tsx')) {
  const css = cssImports(src);
  assert(css.join(',') === './globals.css,./nav.css,./footer.css', `root layout CSS = ${css.join(', ') || 'none'}`);
  return css.join(', ');
}
R.test('RC-1 the root layout loads only globals, nav and footer CSS', () => checkRootLayout());

const CODE = () => [...walk('app', /\.(tsx|ts)$/), ...walk('components', /\.(tsx|ts)$/), ...walk('lib', /\.(tsx|ts)$/)];
function checkShellCss(files = CODE(), readFn = read) {
  const importers = files.filter((f) => /^import\s+["'](@\/app\/nav-student\.css|\.\/nav-student\.css|\.\.\/[./]*app\/nav-student\.css)["'];?\s*$/m.test(readFn(f)));
  assert(importers.join(',') === 'components/nav/student-shell.tsx', `nav-student.css importers: ${importers.join(', ') || 'none'}`);
  return 'one importer: the student shell';
}
R.test('RC-2 the shell stylesheet is route-level (one importer: the shell)', () => checkShellCss());

function checkPieces(files = walk('components/student', /\.(tsx|ts|css)$/), readFn = read, layout = read('app/layout.tsx')) {
  const css = files.filter((f) => f.endsWith('.css'));
  assert(css.length >= 1 && css.every((f) => f.endsWith('.module.css')), `student CSS that is not a CSS Module: ${css.filter((f) => !f.endsWith('.module.css')).join(', ')}`);
  for (const f of files.filter((x) => /\.tsx?$/.test(x))) {
    const imp = cssImports(readFn(f)).concat([...readFn(f).matchAll(/from\s+["']([^"']+\.css)["']/g)].map((m) => m[1]));
    assert(imp.every((i) => /\.module\.css$/.test(i)), `${f} imports a global stylesheet`);
  }
  assert(!/components\/student/.test(layout), 'the root layout imports a student piece stylesheet');
  return `${css.length} module stylesheet(s)`;
}
R.test('RC-3 the student pieces style through a CSS Module only', () => checkPieces());

function checkCap(json = read('scripts/ci/route-js-budget.json')) {
  const cap = JSON.parse(json).caps['css:/layout'];
  assert(Number.isInteger(cap), 'no css:/layout cap');
  assert(cap <= ROOT_CSS_MAX, `css:/layout cap ${cap} B > the UI-0 ratchet ${ROOT_CSS_MAX} B (raising it is the owner's decision)`);
  return `css:/layout cap ${cap} B ≤ ${ROOT_CSS_MAX} B`;
}
R.test('RC-4 the root CSS cap only goes down', () => checkCap());

R.test('RC-5 negative controls', () =>
  controls([
    ['shell CSS back in the root layout', () => checkRootLayout(read('app/layout.tsx').replace('import "./nav.css";\n', 'import "./nav.css";\nimport "./nav-student.css";\n'))],
    ['a new global stylesheet in the root', () => checkRootLayout(read('app/layout.tsx').replace('import "./footer.css";\n', 'import "./footer.css";\nimport "./student.css";\n'))],
    ['a second importer of the shell CSS', () => checkShellCss(undefined, (f) => (f === 'components/shell/app-shell.tsx' ? `import "@/app/nav-student.css";\n${read(f)}` : read(f)))],
    ['no importer (shell unstyled)', () => checkShellCss(undefined, (f) => (f === 'components/nav/student-shell.tsx' ? read(f).replace('import "@/app/nav-student.css";\n', '') : read(f)))],
    ['a global stylesheet for the pieces', () => checkPieces(walk('components/student', /\.(tsx|ts|css)$/).concat(['components/student/x.css']))],
    ['a piece importing a global sheet', () => checkPieces(undefined, (f) => (f.endsWith('buttons.tsx') ? `import "@/app/globals.css";\n${read(f)}` : read(f)))],
    ['cap raised', () => checkCap(read('scripts/ci/route-js-budget.json').replace(/"css:\/layout": \d+/, `"css:/layout": ${ROOT_CSS_MAX + 1}`))],
  ])
);

R.done('UI0-ROOT-CSS');
