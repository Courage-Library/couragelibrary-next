#!/usr/bin/env node
/**
 * DESIGN-V2-FORM-ERRORS — DESIGN-V2-1 P2 (owner 20 Dec 2026, form errors option B; DESIGN_SYSTEM.md "Form errors").
 * Offline, deterministic; reads and renders source only (no network, no DB, no sign-in).
 *   FE-1 THE component (components/forms/form-error.tsx): no filled / bordered box; a 14 px icon + the message in
 *        cl-red-text; role="alert"; the field-error class is the locked red border (cl-red + 1 px ring); a form-level
 *        line is focusable (tabIndex -1) and carries data-auth-error
 *   FE-2 the fix is a real link, the text unchanged: errorFix wraps the words already in the message (credentials →
 *        "reset your password" → /auth/forgot-password; expired reset → "request a new one"); unknown code → no link
 *   FE-3 sign-in / sign-up / forgot / reset, the Google button, AuthInput, the password field and the consent box use it;
 *        none renders the old box (AuthAlert) or the old coral line
 *   FE-4 the old coral box / line live only in components/auth/admin-mfa-alerts.tsx (moved out of the "use client"
 *        auth-ui, whose every export ships to the auth pages) and only admin files import it (pinned palette B until
 *        ADMIN-PALETTE-V3); every other student form moves to FormError / FieldError in P4 (this list only grows)
 *   FE-5 the credentials error sits under the PASSWORD field (errorSlot → "password"), focus moves there; it still
 *        reveals nothing (never under the email field)
 *   FE-6 size: form-error.tsx and the small coin (coin.tsx) import neither next/link nor the class-merge helper
 *        (@/lib/utils → tailwind-merge) — /confirm-age, the auth pages and the expo had neither (route JS budgets)
 *   FE-7 negative controls: each broken variant is caught
 * Run: node scripts/test_form_errors.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..');
const ts = require(require.resolve('typescript', { paths: [ROOT] }));
const React = require(require.resolve('react', { paths: [ROOT] }));
const { renderToStaticMarkup } = require(require.resolve('react-dom/server', { paths: [ROOT] }));
const h = React.createElement;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const r = fn();
    passed++;
    console.log(`  PASS  ${name}${r ? ` — ${r}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 600)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const read = (r) => fs.readFileSync(path.join(ROOT, r), 'utf8');
const STUBS = {};
function loadTs(rel, o = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(o[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(STUBS, id)) return STUBS[id];
    if (id.startsWith('@/')) {
      const t = id.slice(2);
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, o);
    }
    return require(require.resolve(id, { paths: [ROOT] }));
  };
  m._compile(js, file);
  return m.exports;
}

const FE = 'components/forms/form-error.tsx';
const ERR = 'components/auth/auth-errors.ts';
const USERS = {
  'app/(auth)/auth/login/login-form.tsx': /<FormError ref=\{alertRef\} id="login-error"/,
  'app/(auth)/auth/signup/signup-form.tsx': /<FormError ref=\{alertRef\} id="signup-error"/,
  'app/(auth)/auth/forgot-password/forgot-password-form.tsx': /<FormError ref=\{alertRef\} id="forgot-error"/,
  'app/(auth)/auth/update-password/update-password-form.tsx': /<FormError ref=\{alertRef\} id="reset-error"/,
  'components/auth/google-signin-button.tsx': /<FormError id=\{`google-\$\{surface\}-error`\}/,
  'components/auth/password-field.tsx': /from "@\/components\/forms\/form-error"/,
  'components/auth/consent-checkbox.tsx': /from "@\/components\/forms\/form-error"/,
  'components/auth/auth-ui.tsx': /<FormFieldError id=\{errId\} code=\{errorCode\}>/,
};
const isAdmin = (r) => r.startsWith('app/(site)/admin/') || r.startsWith('components/admin/') || r.startsWith('app/(site)/(admin-auth)/') || /^app\/\((?:admin-[\w-]+|mfa-fixture)\)\//.test(r);
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

function checkComponent(o = {}) {
  const src = o[FE] ?? read(FE);
  const { FieldError, FormError, FIELD_ERROR_CLASS } = loadTs(FE, o);
  assert(FIELD_ERROR_CLASS === 'border-cl-red ring-1 ring-cl-red', `FIELD_ERROR_CLASS is "${FIELD_ERROR_CLASS}"`);
  const field = renderToStaticMarkup(h(FieldError, { id: 'x-error', code: 'weak-password' }, 'Use at least 8 characters.'));
  const form = renderToStaticMarkup(h(FormError, { id: 'f-error', code: 'rate-limited' }, 'Too many attempts.'));
  for (const [n, html] of [['field line', field], ['form line', form]]) {
    assert(/^<p [^>]*role="alert"/.test(html), `${n}: not a role="alert" line`);
    const cls = (html.match(/^<p [^>]*class="([^"]*)"/) || [])[1] || '';
    assert(/\btext-cl-red-text\b/.test(cls), `${n}: message not in cl-red-text`);
    assert(!/\b(?:border|bg-|rounded|px-|py-|p-\d|shadow)/.test(cls), `${n}: a box (border / fill / padding) on the line: ${cls}`);
    assert(/<svg[^>]*width="14"[^>]*height="14"/.test(html) && /class="[^"]*\btext-cl-red\b/.test(html), `${n}: not a 14 px icon in cl-red`);
  }
  assert(/tabindex="-1"/.test(form) && /data-auth-error="rate-limited"/.test(form) && /data-form-error=""/.test(form), 'form line: not focusable or no data-auth-error');
  assert(!/cl-coral/.test(src), 'coral in the form error');
  return 'no box · 14 px icon · cl-red-text · role="alert" · red border + 1 px ring';
}

function checkFix(o = {}) {
  const msgs = loadTs('lib/auth/messages.ts', o);
  const { errorFix } = loadTs(ERR, o);
  const { FieldError } = loadTs(FE, o);
  const cases = [
    ['invalid-credentials', 'reset your password', '/auth/forgot-password'],
    ['session-missing', 'request a new one', '/auth/forgot-password'],
  ];
  for (const [code, link, href] of cases) {
    const text = msgs.AUTH_ERRORS[code];
    const f = errorFix(code, text);
    assert(f && f.link === link && f.href === href && f.before + f.link + f.after === text, `${code}: no fix link "${link}" → ${href}, or the text changed`);
    const html = renderToStaticMarkup(h(FieldError, { id: 'e', code }, text));
    assert(new RegExp(`<a [^>]*href="${href.replace(/\//g, '\\/')}"[^>]*>${link}</a>`).test(html), `${code}: the fix is not a rendered link`);
    assert(html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'") === text, `${code}: the rendered text differs from the message`);
  }
  assert(errorFix('rate-limited', msgs.AUTH_ERRORS['rate-limited']) === null && errorFix(null, 'x') === null, 'a fix link where there is none');
  return `${cases.length} fixes linked, text unchanged; others plain`;
}

function checkUsers(o = {}) {
  const bad = [];
  for (const [r, rx] of Object.entries(USERS)) {
    const s = o[r] ?? read(r);
    if (!rx.test(s)) bad.push(`${r}: does not use the shared form error`);
    if (r !== 'components/auth/auth-ui.tsx' && /<AuthAlert\b|cl-coral/.test(s)) bad.push(`${r}: the old box / coral`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `${Object.keys(USERS).length} auth files on FormError / FieldError`;
}

function checkOldOnlyAdmin(o = {}) {
  const files = [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'components'))].map(rel);
  const extra = Object.keys(o).filter((k) => !files.includes(k));
  const bad = [];
  for (const r of [...files, ...extra]) {
    const s = o[r] ?? read(r);
    if (r === 'components/auth/auth-ui.tsx') {
      if (/export (?:const|function) (?:AuthAlert|FieldError)\b|cl-coral/.test(s)) bad.push('auth-ui.tsx still holds the old box / coral');
      continue;
    }
    if (/from\s*"@\/components\/auth\/admin-mfa-alerts"/.test(s) && !isAdmin(r)) bad.push(r);
    if (r !== 'components/auth/admin-mfa-alerts.tsx' && /export (?:const|function) AuthAlert\b/.test(s)) bad.push(`${r}: a second old box`);
  }
  assert(bad.length === 0, `the old coral box / line outside the admin: ${bad.join(', ')}`);
  return 'old box only in the admin MFA panel';
}

function checkCredentials(o = {}) {
  const { errorSlot } = loadTs(ERR, o);
  assert(errorSlot('invalid-credentials') === 'password' && errorSlot('invalid-email') === 'email', `errorSlot(invalid-credentials) = ${errorSlot('invalid-credentials')}`);
  const lf = o['app/(auth)/auth/login/login-form.tsx'] ?? read('app/(auth)/auth/login/login-form.tsx');
  assert(/else if \(slot === "password"\) passwordRef\.current\?\.focus\(\);/.test(lf) && /<PasswordField\s+ref=\{passwordRef\}[\s\S]{0,200}error=\{(?:fields\.errors\.password \|\| )?\(?slot === "password" \? state\?\.error : null\)?\}/.test(lf), 'sign-in: the credentials error is not on the password field / focus does not move there');
  // FORM-VALIDATION-STYLE (owner 24 Dec 2026): our own check (empty password) shows first on the same field; the server's
  // credentials error still lands there
  return 'under the password field, focus moves there';
}

function checkLean(o = {}) {
  const bad = ['components/forms/form-error.tsx', 'components/coins/coin.tsx', 'components/coins/coin-large.tsx'].filter((r) => /from\s+"(?:next\/link|@\/lib\/utils)"/.test(o[r] ?? read(r)));
  assert(bad.length === 0, `imports next/link or the class-merge helper: ${bad.join(', ')}`);
  return 'no next/link, no tailwind-merge';
}

console.log('DESIGN-V2-FORM-ERRORS (DESIGN-V2-1 P2: one shared form error, option B)');
test('FE-1 THE component: no box, 14 px icon, cl-red-text, role="alert", red border + ring', () => checkComponent());
test('FE-2 the fix is a real link; the message text is unchanged', () => checkFix());
test('FE-3 sign-in / sign-up / forgot / reset + Google, AuthInput, password field, consent use it', () => checkUsers());
test('FE-4 the old coral box / line only in the admin (until ADMIN-PALETTE-V3); P4 moves the rest', () => checkOldOnlyAdmin());
test('FE-5 the credentials error under the password field; focus moves there', () => checkCredentials());
test('FE-6 size: no next/link or class-merge helper in the form error / coin', () => checkLean());
test('FE-7 negative controls: each broken variant is caught', () => {
  const mut = (r, a, b) => {
    const s = read(r);
    if (!s.includes(a)) throw new Error(`anchor missing in ${r}: ${a.slice(0, 60)}`);
    return { [r]: s.split(a).join(b) };
  };
  const throws = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  const muts = [
    ['a box on the line', () => checkComponent(mut(FE, 'const LINE = "flex', 'const LINE = "rounded-xl border bg-cl-red-tint px-3 flex'))],
    ['an 18 px icon', () => checkComponent(mut(FE, 'size={14}', 'size={18}'))],
    ['no role="alert" on the field line', () => checkComponent(mut(FE, '<p id={id} role="alert" className={LINE}', '<p id={id} className={LINE}'))],
    ['a fix link that changes the text', () => checkFix(mut(ERR, 'phrase: "reset your password"', 'phrase: "reset password"'))],
    ['sign-in back on AuthAlert', () => checkUsers(mut('app/(auth)/auth/login/login-form.tsx', '<FormError ref={alertRef} id="login-error"', '<AuthAlert ref={alertRef} id="login-error"'))],
    ['a student file importing the old box', () => checkOldOnlyAdmin({ 'app/(site)/settings/_probe.tsx': 'import { AuthAlert } from "@/components/auth/admin-mfa-alerts";' })],
    ['the old box back in auth-ui', () => checkOldOnlyAdmin(mut('components/auth/auth-ui.tsx', 'export function AuthDivider(', 'export function FieldError() { return null; }\nexport function AuthDivider('))],
    ['the class-merge helper back in the form error', () => checkLean(mut(FE, 'import { forwardRef', 'import { cn } from "@/lib/utils";\nimport { forwardRef'))],
    ['credentials back to form-level', () => checkCredentials(mut(ERR, '    case "invalid-credentials":\n      return "password";', '      return "password";'))],
  ];
  const missed = muts.filter(([, fn]) => !throws(fn)).map(([n]) => n);
  assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
  return `${muts.length}/${muts.length} broken variants caught`;
});

console.log(`\nDESIGN-V2-FORM-ERRORS: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
