/**
 * UI-0 FOUNDATION gate helpers (offline, no network, no DB): load a .ts/.tsx file straight from source (TypeScript
 * transpile, the same pattern as scripts/test_admin_shell1.cjs) so the gates render the REAL components with
 * react-dom/server. Stubs: next/link → <a data-next-link>, any *.module.css → class name = its key, any other .css → {}.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const LINK = { __esModule: true, default: ({ href, children, prefetch, ...p }) => React.createElement('a', { href: String(href), 'data-next-link': '', ...p }, children) };
const CSS_MODULE = { __esModule: true, default: new Proxy({}, { get: (_, k) => (typeof k === 'string' ? k : undefined) }) };

/** load `rel` (optionally from a mutated `src`); `stubs` maps import ids to module objects; `over` maps repo paths to mutated sources */
function loadTs(rel, src, stubs = {}, over = {}) {
  const file = path.join(ROOT, rel);
  const code = src ?? (Object.prototype.hasOwnProperty.call(over, rel) ? over[rel] : read(rel));
  const js = ts.transpileModule(code, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (id === 'next/link') return LINK;
    if (/\.module\.css$/.test(id)) return CSS_MODULE;
    if (/\.css$/.test(id)) return {};
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`, `${t}/index.tsx`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, undefined, stubs, over);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

const render = (el) => renderToStaticMarkup(el);
const h = React.createElement;

/** a tiny test runner with the repo's PASS / FAIL lines and the final "N/M passed" line */
function runner(title) {
  let passed = 0;
  let failed = 0;
  const lines = [];
  return {
    test(name, fn) {
      try {
        const info = fn();
        passed++;
        lines.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
      } catch (e) {
        failed++;
        lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
      }
    },
    done(id) {
      console.log(title);
      for (const l of lines) console.log(l);
      console.log(`\n${id}: ${passed}/${passed + failed} passed`);
      process.exit(failed ? 1 : 0);
    },
  };
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
/** replace one exact anchor (a negative control fails loudly when its anchor is gone) */
const mut = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`mutation anchor missing: ${from.slice(0, 80)}`);
  return src.replace(from, to);
};
/** every negative control must make its check throw */
function controls(cases) {
  const missed = [];
  for (const [name, fn] of cases) {
    try {
      fn();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} broken variants caught`;
}

/** all files under `dir` (repo-relative) matching `re` */
function walk(dir, re, out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.next') continue;
      walk(rel, re, out);
    } else if (re.test(e.name)) out.push(rel);
  }
  return out;
}

module.exports = { ROOT, read, loadTs, render, h, React, runner, assert, mut, controls, walk };
