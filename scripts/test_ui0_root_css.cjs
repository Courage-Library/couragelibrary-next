#!/usr/bin/env node
/**
 * UI0-ROOT-CSS gate — the root CSS ratchet (UI-0 FOUNDATION, owner 31 Dec 2026: "root CSS must not grow; new styles go in
 * route-level CSS, not globals") — offline, source only (the bytes themselves are measured on the build by
 * ROUTE-JS-BUDGET, css:/layout).
 *   RC-1 the root layout loads exactly globals.css, nav.css and footer.css — nothing else (the student shell stylesheet is
 *        route-level now)
 *   RC-2 app/nav-student.css has exactly one importer: the student shell component
 *   RC-3 the shared student pieces style through ONE plain stylesheet, components/student/student-ui.css (UI-CSS-MAP-WEIGHT,
 *        owner 2 Jan 2027: a CSS Module ships its whole class-name map as client JS; a plain sheet ships none), never
 *        imported by the root layout, so it adds no class to the root stylesheet; every class in it is sui- prefixed
 *   RC-3b NO file anywhere imports student-ui.module.css (owner D3, 2 Jan 2027)
 *   RC-3c NO stylesheet other than components/student/student-ui.css defines a .sui- class (owner D3, 2 Jan 2027)
 *   RC-4 the ratchet: the css:/layout cap in scripts/ci/route-js-budget.json is at or below ROOT_CSS_MAX (lowered by UI-0
 *        to the measured size after the move; it only goes down — raising it is the owner's decision)
 *   RC-5 negative controls
 * Run: node scripts/test_ui0_root_css.cjs
 */
'use strict';
const fs = require('fs');
const { ROOT, read, runner, assert, controls, walk } = require('./lib/ui0-harness.cjs');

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

const STUDENT_CSS = 'components/student/student-ui.css';
// UI-3 folder exception (owner named OK 2 Jan 2027, backlog ANSWER-CSS-PLAIN): the shared answer player in
// components/student/answer keeps its two CSS Modules until they move to plain CSS; no other file there gets an exception
const ANSWER_DIR = 'components/student/answer/';
const ANSWER_MODULES = [`${ANSWER_DIR}answer.module.css`, `${ANSWER_DIR}player.module.css`];
const ANSWER_IMPORTS = ['./answer.module.css', './player.module.css', '../student-ui.css'];
// every source folder of the repo (node_modules, .next and the dot folders are never scanned) + the files at the root
const SRC_DIRS = ['actions', 'app', 'components', 'config', 'content', 'data', 'lib', 'ops', 'public', 'scripts', 'seed_data', 'services', 'supabase', 'types'];
const ALL = (re) => [...SRC_DIRS.flatMap((d) => walk(d, re)), ...fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isFile() && re.test(e.name)).map((e) => e.name)];
const CODE_RE = /\.(tsx?|jsx?|mjs|cjs|css)$/;
const MODULE_IMPORT = /^\s*(?:import|export)\b[^;\n]*["'][^"'\n]*student-ui\.module\.css["']|\brequire\(\s*["'][^"'\n]*student-ui\.module\.css["']|^\s*@import\s+(?:url\()?["'][^"'\n]*student-ui\.module\.css["']/m;
const MODULE_FILE = ["student-ui", "module", "css"].join("."); // built, so this gate does not match its own control
const selectors = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^}]*\}/g)].map((m) => m[1]);

function checkPieces(files = walk('components/student', /\.(tsx|ts|css)$/), readFn = read, layout = read('app/layout.tsx')) {
  const css = files.filter((f) => f.endsWith('.css') && !ANSWER_MODULES.includes(f));
  assert(css.join(',') === STUDENT_CSS, `student piece stylesheets = ${css.join(', ') || 'none'} (exactly ${STUDENT_CSS}, no CSS Module)`);
  for (const f of files.filter((x) => /\.tsx?$/.test(x))) {
    const src = readFn(f);
    const imp = cssImports(src).concat([...src.matchAll(/from\s+["']([^"']+\.css)["']/g)].map((m) => m[1]));
    const ok = f.startsWith(ANSWER_DIR) ? ANSWER_IMPORTS : ['./student-ui.css'];
    assert(imp.every((i) => ok.includes(i)), `${f} imports ${imp.filter((i) => !ok.includes(i)).join(', ')} (only ${ok.join(', ')})`);
  }
  const classes = [...new Set(selectors(readFn(STUDENT_CSS)).flatMap((sel) => [...sel.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1])))];
  assert(classes.length >= 40, `only ${classes.length} classes in ${STUDENT_CSS}`);
  const bare = classes.filter((c) => !c.startsWith('sui-'));
  assert(!bare.length, `${STUDENT_CSS}: classes without the sui- prefix: ${bare.join(', ')}`);
  assert(!/components\/student/.test(layout), 'the root layout imports a student piece stylesheet');
  return `${STUDENT_CSS}: ${classes.length} sui- classes, plain, not in the root layout`;
}
R.test('RC-3 the student pieces style through the one plain stylesheet (sui- classes)', () => checkPieces());

function checkNoModuleImport(files = ALL(CODE_RE), readFn = read) {
  assert(files.length > 1000, `only ${files.length} code files scanned (wrong folder?)`);
  const bad = files.filter((f) => MODULE_IMPORT.test(readFn(f)));
  assert(!bad.length, `student-ui.module.css imported by: ${bad.join(', ')}`);
  return `${files.length} code files: none imports student-ui.module.css`;
}
R.test('RC-3b no file imports student-ui.module.css', () => checkNoModuleImport());

function checkSuiOnlyHere(files = ALL(/\.css$/), readFn = read) {
  assert(files.length >= 8 && files.includes(STUDENT_CSS), `only ${files.length} stylesheets scanned, or ${STUDENT_CSS} missing`);
  const bad = files.filter((f) => f !== STUDENT_CSS && selectors(readFn(f)).some((sel) => /\.sui-/.test(sel)));
  assert(!bad.length, `a .sui- class defined outside ${STUDENT_CSS}: ${bad.join(', ')}`);
  return `${files.length} stylesheets: .sui- classes only in ${STUDENT_CSS}`;
}
R.test('RC-3c no other stylesheet defines a .sui- class', () => checkSuiOnlyHere());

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
    ['a second stylesheet for the pieces', () => checkPieces(walk('components/student', /\.(tsx|ts|css)$/).concat(['components/student/x.css']))],
    ['the CSS Module back next to the pieces', () => checkPieces(walk('components/student', /\.(tsx|ts|css)$/).concat(['components/student/student-ui.module.css']))],
    ['a piece importing a global sheet', () => checkPieces(undefined, (f) => (f.endsWith('buttons.tsx') ? `import "@/app/globals.css";\n${read(f)}` : read(f)))],
    ['a piece back on the CSS Module', () => checkPieces(undefined, (f) => (f.endsWith('topic-rail.tsx') ? read(f).replace('import "./student-ui.css";', 'import s from "./student-ui.module.css";') : read(f)))],
    ['an unprefixed class in the sheet', () => checkPieces(undefined, (f) => (f === STUDENT_CSS ? read(f).replace('.sui-chevron {', '.chevron {') : read(f)))],
    ['the root layout importing the sheet', () => checkPieces(undefined, read, read('app/layout.tsx').replace('import "./footer.css";\n', 'import "./footer.css";\nimport "@/components/student/student-ui.css";\n'))],
    ['a page importing the CSS Module', () => checkNoModuleImport(undefined, (f) => (f === 'app/(focus)/practice/session/layout.tsx' ? `import s from "@/components/student/student-ui.module.css";\n${read(f)}` : read(f)))],
    ['a lib file requiring the CSS Module', () => checkNoModuleImport(undefined, (f) => (f === 'lib/mastery/topic-status.ts' ? `${read(f)}\nconst s = require("../../components/student/${MODULE_FILE}");\n` : read(f)))],
    ['a stylesheet @importing the CSS Module', () => checkNoModuleImport(undefined, (f) => (f === 'app/nav-student.css' ? `@import "../components/student/student-ui.module.css";\n${read(f)}` : read(f)))],
    ['a .sui- class in the shell stylesheet', () => checkSuiOnlyHere(undefined, (f) => (f === 'app/nav-student.css' ? `${read(f)}\n.cl-ss__x .sui-row {\n  gap: 4px;\n}\n` : read(f)))],
    ['a .sui- class in another CSS Module', () => checkSuiOnlyHere(undefined, (f) => (f === 'components/admin/settings/mastery-rules.module.css' ? `${read(f)}\n.sui-chip {\n  gap: 4px;\n}\n` : read(f)))],
    ['cap raised', () => checkCap(read('scripts/ci/route-js-budget.json').replace(/"css:\/layout": \d+/, `"css:/layout": ${ROOT_CSS_MAX + 1}`))],
  ])
);

R.done('UI0-ROOT-CSS');
