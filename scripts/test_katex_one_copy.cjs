#!/usr/bin/env node
/**
 * WORKER-SIZE-TRIM B1 gate (owner, 2026-12-19) — KATEX-ONE-COPY: katex ships ONCE in the worker, rendering unchanged.
 *
 * Why: webpack bundled katex into two server layers (React Server Components + server actions) — 542 KiB of the
 * worker for one library. `serverExternalPackages: ["katex"]` (next.config.ts) leaves it out of the webpack chunks;
 * OpenNext then bundles node_modules/katex ONCE. Same version (pinned 0.16.11), same options (lib/lessons/katex-render.ts).
 *
 *   K-1 next.config.ts externalizes exactly katex (no other package slips in with it).
 *   K-2 katex is pinned exactly (package.json + lockfile 0.16.11) — the external copy is the version webpack bundled.
 *   K-3 katex's CommonJS build and its ESM build (whichever the server resolves) render the SAME HTML for every sample,
 *       display (html) and inline (htmlAndMathml), with the production options — incl. a refused / broken formula.
 *   K-4 the safety options are unchanged (trust:false, strict:"error", throwOnError:false, maxSize, maxExpand).
 * Run: node scripts/test_katex_one_copy.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  let out;
  try { out = await fn(); } catch (e) { out = e; }
  if (out instanceof Error || out === false) { failed++; console.log(`  FAIL  ${name}${out instanceof Error ? ` — ${out.message}` : ''}`); }
  else { passed++; console.log(`  PASS  ${name}${typeof out === 'string' ? ` — ${out}` : ''}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

// the options of lib/lessons/katex-render.ts (K-4 proves they are still these)
const OPTIONS = { trust: false, strict: 'error', throwOnError: false, maxSize: 10, maxExpand: 100 };
const SAMPLES = [
  'x^2 + y^2 = z^2', '\\frac{a}{b}', '\\sqrt{2}', '\\sqrt[3]{27} = 3', '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
  '\\int_0^1 x\\,dx', '\\alpha + \\beta = \\gamma', '\\text{speed} = \\frac{\\text{distance}}{\\text{time}}',
  'a \\times b \\div c', '50\\%', 'a \\le b \\ge c \\neq d', '\\left( \\frac{1}{2} \\right)^2', '\\pi r^2',
  '\\overline{AB} \\parallel \\overline{CD}', '\\angle ABC = 90^\\circ', '\\log_{10} 100 = 2', 'x_{1}, x_{2}, \\ldots, x_{n}',
  '\\begin{matrix} a & b \\\\ c & d \\end{matrix}', '\\frac{', '\\href{https://x.invalid}{x}', '\\unknowncommand',
];

(async () => {
  console.log('KATEX-ONE-COPY (offline)');

  await test('K-1 next.config.ts externalizes exactly katex', () => {
    const src = fs.readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
    const m = src.match(/serverExternalPackages:\s*\[([^\]]*)\]/);
    assert(m, 'no serverExternalPackages in next.config.ts');
    const list = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
    assert(list.length === 1 && list[0] === 'katex', `serverExternalPackages is [${list.join(', ')}] (want exactly katex)`);
    return 'serverExternalPackages: ["katex"]';
  });

  await test('K-2 katex pinned exactly (package.json + lockfile)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    const want = pkg.dependencies.katex;
    assert(/^\d+\.\d+\.\d+$/.test(want), `package.json katex "${want}" is not an exact version`);
    assert(lock.packages['node_modules/katex'].version === want, `lockfile katex ${lock.packages['node_modules/katex'].version} ≠ ${want}`);
    return `katex ${want}`;
  });

  await test('K-3 the CommonJS and ESM builds render the same HTML (display + inline, every sample)', async () => {
    const cjs = require('katex');
    const esm = (await import('katex')).default;
    assert(typeof cjs.renderToString === 'function' && typeof esm.renderToString === 'function', 'katex did not load');
    let n = 0;
    for (const s of SAMPLES) for (const mode of ['display', 'inline']) {
      const o = { ...OPTIONS, displayMode: mode === 'display', output: mode === 'display' ? 'html' : 'htmlAndMathml' };
      const r = (k) => { try { return k.renderToString(s, o); } catch (e) { return `THREW ${e && e.name}`; } };
      const a = r(cjs);
      const b = r(esm);
      assert(a === b, `"${s}" (${mode}) renders differently`);
      n++;
    }
    return `${n} renders identical (${SAMPLES.length} formulas × display / inline)`;
  });

  await test('K-4 the production options are unchanged', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib/lessons/katex-render.ts'), 'utf8');
    const block = (src.match(/export const KATEX_OPTIONS = \{([\s\S]*?)\} as const;/) || [])[1] || '';
    const got = Object.fromEntries([...block.matchAll(/(\w+):\s*([^,\n]+),/g)].map((m) => [m[1], m[2].trim().replace(/^"(.*)"$/, '$1')]));
    const want = { trust: 'false', strict: 'error', throwOnError: 'false', maxSize: '10', maxExpand: '100' };
    assert(JSON.stringify(got) === JSON.stringify(want), `KATEX_OPTIONS changed: ${JSON.stringify(got)}`);
    return 'trust:false · strict:"error" · throwOnError:false · maxSize 10 · maxExpand 100';
  });

  console.log(`\nKATEX-ONE-COPY: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
