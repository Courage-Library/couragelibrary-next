/**
 * DESIGN-V2-1 P1: one reader for the colour tokens in app/globals.css (or any stylesheet text), shared by the palette
 * gates. Same rule as BRAND-1 / R-5: the FIRST declaration of a custom property wins, var(--x) chains are followed.
 *   parseVars(cssText)            → { 'color-primary-600': 'var(--…)' | '#…', … }
 *   resolveAll(vars)              → { 'color-primary-600': '#475bff', … } every --color-* that resolves to a hex
 */
'use strict';
function parseVars(css) {
  const vars = {};
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of clean.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) if (!(m[1] in vars)) vars[m[1]] = m[2].trim();
  return vars;
}
function resolve(vars, key) {
  let v = vars[key];
  for (let i = 0; i < 8 && v && /^var\(--[\w-]+\)$/.test(v); i++) v = vars[v.slice(6, -1)];
  return v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}
function resolveAll(vars) {
  const out = {};
  for (const k of Object.keys(vars).sort()) {
    if (!k.startsWith('color-')) continue;
    const r = resolve(vars, k);
    if (r) out[k] = r;
  }
  return out;
}
module.exports = { parseVars, resolve, resolveAll };
