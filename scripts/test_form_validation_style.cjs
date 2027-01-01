#!/usr/bin/env node
/**
 * FORM-VALIDATION-STYLE (owner 24 Dec 2026; approved mockup "Form validation style") — offline gate, no network, no secrets.
 * The browser's own validation tooltip is replaced on every student form by OUR message in error style B
 * (components/forms/form-error.tsx), from one hook: components/forms/field-check.ts.
 *   V-1 every student form in STUDENT_FORMS is noValidate; DISCOVERY: any other non-admin form with a native check
 *       (required, type=email/url/number, minLength, pattern, min/max) must be listed in LATER (owner decision) or
 *       NOT_STUDENT (with the reason) — a new student form cannot slip back to the tooltip
 *   V-2 the messages, word for word (the owner's six + the deletion tick, owner-approved 24 Dec 2026); the consent box uses the same words
 *   V-3 the rules: e-mail empty / without @ or domain, name empty, password empty, new password ≥ 8 with a letter and a
 *       digit (the server's rule), current password only "not empty"
 *   V-4 the hook's behaviour (fake React): leaving an EMPTY field shows nothing; leaving a filled one checks it; typing
 *       never shows a new message but clears a fixed one; submit shows every message, focuses the FIRST problem and
 *       sends nothing; a clean form goes on to the next step (the captcha gate)
 *   V-5 wiring: each form uses the hook (blur + change on the <form>, the check BEFORE the captcha gate); sign-up checks
 *       the consent first; type="email", inputMode="email" and autoComplete stay; a client message never carries the
 *       server's error code
 *   V-6 screen readers: a field in error has aria-invalid + aria-describedby pointing at its line (render)
 *   V-7 rendered forms carry novalidate and keep the mobile keyboard / autofill attributes
 *   V-8 the server is unchanged: the auth, confirm-age and delete actions and the server messages are pinned
 *   every rule has negative controls (a mutated copy must FAIL)
 * Run: node scripts/test_form_validation_style.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET (prints only fixed texts; required for consistency)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const mut = (src, a, b) => {
  const n = src.split(a).length - 1;
  if (n !== 1) throw new Error(`negative control could not apply (${n}× "${a.slice(0, 60)}")`);
  return src.replace(a, () => b);
};
/** a negative control: the check must report a problem for the mutated copy */
function mustCatch(label, problems) {
  assert(problems.length > 0, `negative control NOT caught: ${label}`);
}

const P = {
  check: 'components/forms/field-check.ts',
  login: 'app/(auth)/auth/login/login-form.tsx',
  signup: 'app/(auth)/auth/signup/signup-form.tsx',
  forgot: 'app/(auth)/auth/forgot-password/forgot-password-form.tsx',
  reset: 'app/(auth)/auth/update-password/update-password-form.tsx',
  confirmAge: 'app/(site)/confirm-age/page.tsx',
  del: 'components/privacy/delete-confirm-form.tsx',
  understood: 'components/privacy/understood-form.tsx',
  screens: 'components/privacy/deletion-screens.tsx',
  profile: 'components/settings/username-form.tsx', // the settings form (ONBOARD-1 Phase C moved it here)
  consent: 'components/auth/consent-checkbox.tsx',
  ui: 'components/auth/auth-ui.tsx',
  base: 'components/auth/auth-ui-base.tsx', // AUTH-UI-SPLIT: FIELD_CLASS lives here (auth-ui re-exports it)
  pw: 'components/auth/password-field.tsx',
};

// ── V-1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** the owner's list: sign-in, sign-up, forgot / reset password, delete-confirm (+ its tick), settings, confirm-age */
// EMAIL-OTP (owner 24 Dec 2026): the code screen's two forms (the code, "Send a new code") are student forms too
const STUDENT_FORMS = [P.login, P.signup, P.forgot, P.reset, P.confirmAge, P.del, P.understood, P.profile, 'components/auth/code-screen.tsx'];
/** student forms with a native check that are NOT in this lane: they need messages the owner has not approved yet */
// owner 24 Dec 2026: not this release. FORM-VALIDATION-2 (docs/ops/BACKLOG.md) takes the first four (same style, messages
// for the owner's approval); the institutes batch and expo feedback forms stay as they are (owner decision)
const LATER = {
  'app/(site)/community/[id]/thread-client.tsx': 'FORM-VALIDATION-2: reply box (required)',
  'app/(site)/community/new/new-thread-client.tsx': 'FORM-VALIDATION-2: new thread title + body (required)',
  'app/(site)/mock-tests/[id]/page.tsx': 'FORM-VALIDATION-2: mock-test start form (required)',
  'components/support/ticket-form.tsx': 'FORM-VALIDATION-2: support ticket (required)',
  'app/(site)/institutes/[slug]/batches/[batchId]/batch-client.tsx': 'stays as it is (owner 24 Dec 2026)',
  'components/expo/feedback-form.tsx': 'stays as it is (owner 24 Dec 2026): already noValidate with its own messages (EXPO lane)',
};
/** not student-facing */
const NOT_STUDENT = {
  'app/(site)/faculty/evaluations/[id]/eval-console-client.tsx': 'faculty marking console (staff)',
  'app/(site)/admin/team/team-view.tsx': 'admin team page (staff)',
};
const NATIVE = /\brequired\b|type="(?:email|url|number)"|\bminLength\b|\bpattern=|\bmin=\{|\bmax=\{/;
const hasForm = (src) => /<form\b/.test(src);
/** the opening <form …> tags, JSX-aware (a `>` inside {…}, e.g. an arrow `=>`, does not end the tag) */
function formTags(src) {
  const out = [];
  for (let i = src.indexOf("<form"); i >= 0; i = src.indexOf("<form", i + 1)) {
    if (!/[\s>]/.test(src[i + 5] || "")) continue;
    let depth = 0;
    let j = i;
    for (; j < src.length; j++) {
      const c = src[j];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push(src.slice(i, j + 1));
  }
  return out;
}
const formIsNoValidate = (src) => {
  const forms = formTags(src);
  return forms.length > 0 && forms.every((f) => /\bnoValidate\b/.test(f));
};
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.tsx$/.test(e.name)) out.push(rel);
  }
  return out;
}
function discoveryProblems(files, srcOf) {
  const why = [];
  for (const f of files) {
    if (/^app\/\(admin\)|^app\/admin\/|^components\/admin\/|\/dev\/|\.fixture\./.test(f)) continue;
    const src = srcOf(f);
    if (!hasForm(src)) continue;
    // a server component's <form> around a client field (confirm-age) counts too
    if (STUDENT_FORMS.includes(f)) {
      if (!formIsNoValidate(src)) why.push(`${f}: a student form without noValidate`);
      continue;
    }
    if (LATER[f] || NOT_STUDENT[f]) continue;
    if (NATIVE.test(src)) why.push(`${f}: a form with a native check (the browser tooltip) — noValidate + our messages, or list it`);
  }
  return why;
}
test('V-1 every student form is noValidate; no other form with a native check is unlisted', () => {
  const files = [...walk('app'), ...walk('components')];
  for (const f of STUDENT_FORMS) assert(files.includes(f), `missing ${f}`);
  const why = discoveryProblems(files, read);
  assert(!why.length, why.join('\n'));
  for (const f of Object.keys({ ...LATER, ...NOT_STUDENT })) assert(fs.existsSync(path.join(ROOT, f)), `listed but gone: ${f} (remove it from the list)`);
  // the deletion screen's tick moved to a client form (UnderstoodForm); its other forms are buttons only (no field)
  assert(!NATIVE.test(read(P.screens)) && read(P.screens).includes('<UnderstoodForm />'), 'deletion-screens: a native check is back (the tick belongs in UnderstoodForm)');
  // negative controls
  mustCatch('sign-in without noValidate', discoveryProblems(files, (f) => (f === P.login ? mut(read(f), ' noValidate className', ' className') : read(f))));
  mustCatch('confirm-age without noValidate', discoveryProblems(files, (f) => (f === P.confirmAge ? mut(read(f), 'action={confirmAgeAction} noValidate', 'action={confirmAgeAction}') : read(f))));
  mustCatch('a new unlisted student form with required', discoveryProblems([...files, 'components/x/new-form.tsx'], (f) => (f === 'components/x/new-form.tsx' ? '<form action="/x"><input required /></form>' : read(f))));
  return `${STUDENT_FORMS.length} student forms noValidate · ${Object.keys(LATER).length} later (owner) · ${Object.keys(NOT_STUDENT).length} not student · 3/3 negative controls caught`;
});

// ── loader ──────────────────────────────────────────────────────────────────────────────────────────────────────
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch: _p, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
  'next/script': { __esModule: true, default: (p) => React.createElement('script', { src: p.src }) },
  'next/navigation': { useSearchParams: () => new URLSearchParams(), usePathname: () => '/auth/login', useRouter: () => ({}) },
  '@/app/(site)/auth/actions': { __esModule: true, loginAction: async () => null, signupAction: async () => null, forgotPasswordAction: async () => null, updatePasswordAction: async () => null },
  '@/app/(site)/auth/google-actions': { __esModule: true, signInWithGoogleAction: async () => null },
};
function loadTs(rel, stubs = STUBS, src = null) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, stubs);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

// ── V-2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const OWNER_MESSAGES = {
  emailEmpty: 'Enter your e-mail',
  emailFormat: 'Enter a full e-mail address, like name@gmail.com',
  nameEmpty: 'Enter your full name',
  passwordEmpty: 'Enter a password',
  passwordRule: 'Use at least 8 characters, with a letter and a number',
  terms: 'Tick the box to agree to the Terms and Privacy Policy',
  understood: 'Tick the box to confirm you understand', // owner-approved with the screenshots, 24 Dec 2026
};
function messageProblems(checkSrc, consentSrc, understoodSrc = read(P.understood)) {
  const why = [];
  const M = loadTs(P.check, STUBS, checkSrc).CHECK_MESSAGES;
  // the terms message lives in the consent box, the deletion tick's in its form (kept out of the auth pages: ROUTE-JS-BUDGET)
  const c = /export const CONSENT_ERROR = "([^"]*)"/.exec(consentSrc);
  const u = /export const UNDERSTOOD_ERROR = "([^"]*)"/.exec(understoodSrc);
  const all = { ...M, terms: c && c[1], understood: u && u[1] };
  for (const [k, v] of Object.entries(OWNER_MESSAGES)) if (all[k] !== v) why.push(`${k}: "${all[k]}" ≠ "${v}"`);
  for (const k of Object.keys(M)) if (!(k in OWNER_MESSAGES) || k === "terms" || k === "understood") why.push(`unpinned or duplicated message ${k}`);
  return why;
}
test('V-2 the messages, word for word; the consent box says the same', () => {
  const why = messageProblems(read(P.check), read(P.consent));
  assert(!why.length, why.join('\n'));
  mustCatch('a reworded e-mail message', messageProblems(mut(read(P.check), '"Enter your e-mail"', '"Please enter your email"'), read(P.consent)));
  mustCatch('the old consent text', messageProblems(read(P.check), mut(read(P.consent), '"Tick the box to agree to the Terms and Privacy Policy"', '"Please accept the Terms and Privacy Policy to continue."')));
  mustCatch('an extra unpinned message', messageProblems(mut(read(P.check), '  nameEmpty:', '  extra: "x",\n  nameEmpty:'), read(P.consent)));
  return `${Object.keys(OWNER_MESSAGES).length} messages pinned · 3/3 negative controls caught`;
});

// ── V-3 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const el = (value, name = 'x', extra = {}) => ({ value, name, checked: false, focused: 0, focus() { this.focused++; }, ...extra });
function ruleProblems(src) {
  const why = [];
  const F = loadTs(P.check, STUBS, src);
  const M = OWNER_MESSAGES;
  const cases = [
    ['checkEmail', '', M.emailEmpty],
    ['checkEmail', '   ', M.emailEmpty],
    ['checkEmail', 'jan8', M.emailFormat],
    ['checkEmail', 'student@mail', M.emailFormat],
    ['checkEmail', '@mail.test', M.emailFormat],
    ['checkEmail', 'stu dent@mail.test', M.emailFormat],
    ['checkEmail', 'student@mail.test', ''],
    ['checkEmail', '  student@mail.test  ', ''],
    ['checkName', '', M.nameEmpty],
    ['checkName', '  ', M.nameEmpty],
    ['checkName', 'Asha Rao', ''],
    ['checkPassword', '', M.passwordEmpty],
    ['checkPassword', 'x', ''], // a password the student already has: no length rule
    ['checkNewPassword', '', M.passwordEmpty],
    ['checkNewPassword', 'abc1', M.passwordRule],
    ['checkNewPassword', 'abcdefgh', M.passwordRule],
    ['checkNewPassword', '12345678', M.passwordRule],
    ['checkNewPassword', 'abcdefg1', ''],
    ['checkNewPassword', 'ABCDEFG1', ''],
  ];
  for (const [fn, v, want] of cases) {
    const got = F[fn](el(v));
    if (got !== want) why.push(`${fn}(${JSON.stringify(v)}) = "${got}", want "${want}"`);
  }
  return why;
}
test('V-3 the rules (e-mail, name, password, new password = the server rule)', () => {
  const why = ruleProblems(read(P.check));
  assert(!why.length, why.join('\n'));
  // the new-password rule is the server's: the same verdict as lib/auth/messages.ts isAcceptablePassword on every sample
  const { isAcceptablePassword } = loadTs('lib/auth/messages.ts');
  const { checkNewPassword } = loadTs(P.check);
  for (const v of ['', 'a1', 'abcdefg1', '1234567a', 'abcdefgh', '12345678', 'Ab1Ab1Ab', 'é1é1é1é1', 'abc 1234', 'x'.repeat(7) + '1', 'x'.repeat(6) + '1']) {
    assert(isAcceptablePassword(v) === (checkNewPassword(el(v)) === ''), `new password ${JSON.stringify(v)}: the client and the server disagree`);
  }
  mustCatch('an e-mail without a domain dot accepted', ruleProblems(mut(read(P.check), String.raw`/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/`, String.raw`/^[^\s@]+@[^\s@]+$/`)));
  mustCatch('no digit needed', ruleProblems(mut(read(P.check), ' && /\\d/.test(v)', '')));
  mustCatch('the length rule on a current password', ruleProblems(mut(read(P.check), '(el.value ? "" : M.passwordEmpty)', '(el.value.length >= 8 ? "" : M.passwordEmpty)')));
  mustCatch('a name of spaces accepted', ruleProblems(mut(read(P.check), '(el.value.trim() ? "" : M.nameEmpty)', '(el.value ? "" : M.nameEmpty)')));
  return '19 cases · 4/4 negative controls caught';
});

// ── V-4 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function hookWorld(src) {
  let slot;
  const fakeReact = {
    useState: (init) => {
      if (slot === undefined) slot = init;
      return [slot, (v) => (slot = typeof v === 'function' ? v(slot) : v)];
    },
  };
  const F = loadTs(P.check, { ...STUBS, react: fakeReact }, src);
  const rules = { email: F.checkEmail, password: F.checkNewPassword };
  const render = () => F.useFieldCheck(rules); // each call = one render with the latest state
  return { render };
}
function hookProblems(src) {
  const why = [];
  const M = OWNER_MESSAGES;
  const w = hookWorld(src);
  const email = el('', 'email');
  const pw = el('', 'password');
  const other = el('', 'next'); // a field without a rule (hidden input) is ignored
  const form = { elements: [email, other, pw] };
  // leaving an EMPTY field: nothing
  w.render().onBlur({ target: email });
  if (w.render().errors.email) why.push('leaving an empty field showed a message');
  // typing into a field with no message: never a new message
  email.value = 'jan';
  w.render().onChange({ target: email });
  if (w.render().errors.email) why.push('a message appeared while typing');
  // leaving the filled field: checked
  w.render().onBlur({ target: email });
  if (w.render().errors.email !== M.emailFormat) why.push(`leaving "jan": "${w.render().errors.email}"`);
  // typing again: the message stays the field's, and clears as soon as it is fixed
  email.value = 'student@mail.test';
  w.render().onChange({ target: email });
  if (w.render().errors.email) why.push('the message did not clear once fixed');
  // submit with problems: every message, focus on the FIRST problem, nothing sent, next step not called
  email.value = 'jan8';
  pw.value = '';
  let prevented = 0;
  let nextCalls = 0;
  w.render().guard({ currentTarget: form, preventDefault: () => prevented++ }, () => nextCalls++);
  const e1 = w.render().errors;
  if (e1.email !== M.emailFormat || e1.password !== M.passwordEmpty) why.push(`submit messages: ${JSON.stringify(e1)}`);
  if (!prevented) why.push('submit with problems was sent');
  if (nextCalls) why.push('submit with problems went on to the captcha gate');
  if (email.focused !== 1 || pw.focused !== 0) why.push(`focus: email ${email.focused}, password ${pw.focused} (want the first problem)`);
  // check() returns the first problem in field order
  email.value = 'student@mail.test';
  if (w.render().check(form) !== pw) why.push('check() did not return the first problem');
  // a clean form: nothing prevented, the next step runs, no messages left
  pw.value = 'abcdefg1';
  prevented = 0;
  w.render().guard({ currentTarget: form, preventDefault: () => prevented++ }, () => nextCalls++);
  if (prevented || nextCalls !== 1) why.push(`clean submit: prevented ${prevented}, next ${nextCalls}`);
  if (Object.values(w.render().errors).some(Boolean)) why.push('messages left after a clean submit');
  return why;
}
test('V-4 behaviour: never while typing, on leaving a filled field, all on submit, focus on the first, clears when fixed', () => {
  const why = hookProblems(read(P.check));
  assert(!why.length, why.join('\n'));
  const s = read(P.check);
  mustCatch('checks on every keystroke', hookProblems(mut(s, '      if (errors[el.name]) run(el);', '      run(el);')));
  mustCatch('checks an empty field on leaving', hookProblems(mut(s, '      if (el.value) run(el);', '      run(el);')));
  mustCatch('focus on the LAST problem', hookProblems(mut(s, '        first ??= el;', '        first = el;')));
  mustCatch('a submit with problems is still sent', hookProblems(mut(s, '        e.preventDefault();\n        bad.focus();', '        bad.focus();')));
  mustCatch('the captcha gate runs even with problems', hookProblems(mut(s, '      } else next?.(e);', '      }\n      next?.(e);')));
  return '5/5 negative controls caught';
});

// ── V-5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const WIRED = {
  [P.login]: { rules: ['email: checkEmail', 'password: checkPassword'], submit: 'onSubmit={(e) => fields.guard(e, gate.guard)}', email: true },
  [P.signup]: { rules: ['fullName: checkName', 'email: checkEmail', 'password: checkNewPassword'], submit: 'onSubmit={onSubmit}', email: true },
  [P.forgot]: { rules: ['email: checkEmail'], submit: 'onSubmit={(e) => fields.guard(e, gate.guard)}', email: true },
  [P.reset]: { rules: ['password: checkNewPassword', 'confirmPassword: checkPassword'], submit: 'onSubmit={(e) => fields.guard(e)}' },
  [P.del]: { rules: ['password: checkPassword'], submit: 'onSubmit={(e) => fields.guard(e, gate.guard)}' },
};
function wiringProblems(srcOf) {
  const why = [];
  for (const [f, w] of Object.entries(WIRED)) {
    const s = srcOf(f);
    const form = formTags(s)[0] || '';
    for (const r of w.rules) if (!s.includes(r)) why.push(`${f}: rule "${r}" missing`);
    if (!form.includes('onBlur={fields.onBlur}') || !form.includes('onChange={fields.onChange}')) why.push(`${f}: blur / change not on the <form>`);
    if (!form.includes(w.submit)) why.push(`${f}: submit is not "${w.submit}"`);
    if (/onSubmit=\{\(e\) => gate\.guard\(e\)\}/.test(form)) why.push(`${f}: the captcha gate runs before our check`);
    // every field error: our message first, the server's otherwise; never the server code on our message
    for (const m of s.matchAll(/error=\{fields\.errors\.(\w+)[^}]*\}(?: errorCode=\{([^}]*)\})?/g)) {
      if (m[2] !== undefined && !m[2].startsWith(`fields.errors.${m[1]} ? null`)) why.push(`${f}: ${m[1]} carries the server code on our message`);
    }
    if (w.email && !/type="email" inputMode="email" autoComplete="email"/.test(s)) why.push(`${f}: the e-mail field lost type / inputMode / autoComplete`);
  }
  const su = srcOf(P.signup);
  if (!/const bad = fields\.check\(e\.currentTarget\);\n\s*if \(!isTicked\(\) \|\| bad\) \{\n\s*e\.preventDefault\(\);\n\s*if \(!isTicked\(\)\) blockConsent\(\);\n\s*else bad\?\.focus\(\);/.test(su)) why.push('sign-up: the consent is not checked first (with every message shown)');
  if (!/gate\.guard\(e\);\n\s*\};/.test(su)) why.push('sign-up: the captcha gate is not the last step');
  const ca = srcOf(P.confirmAge);
  if (!/<ConsentCheckbox id="confirm-consent" required autoFocus=\{error === CONSENT_ERROR\}/.test(ca)) why.push('confirm-age: the box is not focused when it comes back unticked');
  const u = srcOf(P.understood);
  if (!/if \(!box\.checked\) \{\n\s*e\.preventDefault\(\);\n\s*setError\(true\);\n\s*box\.focus\(\);/.test(u)) why.push('deletion tick: an unticked Continue is not stopped with our message + focus');
  if (!u.includes('{UNDERSTOOD_ERROR}')) why.push('deletion tick: not the pinned message');
  return why;
}
test('V-5 wiring: blur/change on the form, our check before the captcha gate, consent first, mobile attributes kept', () => {
  const why = wiringProblems(read);
  assert(!why.length, why.join('\n'));
  const neg = (f, a, b) => wiringProblems((x) => (x === f ? mut(read(x), a, b) : read(x)));
  mustCatch('sign-in: captcha gate instead of our check', neg(P.login, 'onSubmit={(e) => fields.guard(e, gate.guard)}', 'onSubmit={(e) => gate.guard(e)}'));
  mustCatch('forgot: inputMode dropped', neg(P.forgot, 'type="email" inputMode="email" autoComplete="email"', 'type="email" autoComplete="email"'));
  mustCatch('sign-up: consent checked after the fields', neg(P.signup, '      if (!isTicked()) blockConsent();\n      else bad?.focus();', '      if (bad) bad.focus();\n      else blockConsent();'));
  mustCatch('reset: our message carries the server code', neg(P.reset, 'errorCode={fields.errors.password ? null : state?.code}', 'errorCode={state?.code}'));
  mustCatch('delete: no blur check', neg(P.del, ' onBlur={fields.onBlur}', ''));
  mustCatch('deletion tick: sent unticked', neg(P.understood, '          e.preventDefault();\n          setError(true);', '          setError(true);'));
  return `${Object.keys(WIRED).length} hook forms + confirm-age + deletion tick · 6/6 negative controls caught`;
});

// ── V-6 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const h = React.createElement;
function ariaProblems(uiSrc) {
  const why = [];
  const { AuthInput } = loadTs(P.ui, STUBS, uiSrc);
  const { PasswordField } = loadTs(P.pw);
  const { ConsentCheckbox } = loadTs(P.consent);
  const M = OWNER_MESSAGES;
  const cases = [
    ['e-mail', h(AuthInput, { id: 'e', label: 'Email', name: 'email', type: 'email', error: M.emailFormat }), 'e', M.emailFormat],
    ['password', h(PasswordField, { id: 'p', name: 'password', label: 'Password', autoComplete: 'new-password', error: M.passwordRule }), 'p', M.passwordRule],
    ['consent', h(ConsentCheckbox, { id: 'c', error: M.terms }), 'c', M.terms],
  ];
  for (const [label, node, id, msg] of cases) {
    const html = renderToStaticMarkup(node);
    const input = (html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`)) || [''])[0];
    if (!/aria-invalid="true"/.test(input)) why.push(`${label}: no aria-invalid`);
    const desc = (/aria-describedby="([^"]*)"/.exec(input) || [])[1] || '';
    if (!desc.split(' ').includes(`${id}-error`)) why.push(`${label}: aria-describedby does not point at the message`);
    const line = (html.match(new RegExp(`<p id="${id}-error"[^>]*>[\\s\\S]*?</p>`)) || [''])[0];
    if (!line.includes(msg) || !/role="alert"/.test(line) || !/data-field-error/.test(line)) why.push(`${label}: the message line (style B, role=alert) is missing`);
    if (/data-auth-error="[a-z]/.test(line)) why.push(`${label}: a server code on our message`);
  }
  return why;
}
test('V-6 screen readers: aria-invalid + aria-describedby → the style-B line (role="alert")', () => {
  const why = ariaProblems(read(P.ui));
  assert(!why.length, why.join('\n'));
  mustCatch('AuthInput without aria-describedby', ariaProblems(mut(read(P.ui), 'aria-describedby={describedBy} className', 'className')));
  // owner 24 Dec 2026: a field in error stays red while focused (red border + soft red ring), never blue
  const redFocus = (ui) => (/export const FIELD_CLASS =\s*"[^"]*focus:border-cl-blue[^"]*aria-invalid:focus:border-cl-red aria-invalid:focus:ring-cl-red-tint"/.test(ui) ? [] : ['an invalid field turns blue when focused']);
  assert(!redFocus(read(P.base)).length, 'an invalid field turns blue when focused');
  mustCatch('invalid field blue on focus', redFocus(mut(read(P.base), ' aria-invalid:focus:border-cl-red aria-invalid:focus:ring-cl-red-tint', '')));
  return '3 field kinds · red while focused · 2/2 negative controls caught';
});

// ── V-7 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('V-7 rendered forms: novalidate on the form; e-mail keeps type / inputmode / autocomplete; passwords keep autocomplete', () => {
  const CAPTCHA = { siteKey: '1x00000000000000000000AA' };
  const out = [];
  for (const [rel, exp, props, want] of [
    [P.login, 'LoginForm', { captcha: CAPTCHA, signupOpen: true }, ['autoComplete="current-password"', 'email']],
    [P.signup, 'SignupForm', { captcha: CAPTCHA }, ['autoComplete="new-password"', 'email']],
    [P.forgot, 'ForgotPasswordForm', { captcha: CAPTCHA }, ['email']],
  ]) {
    const Comp = loadTs(rel)[exp];
    assert(Comp, `${rel}: no ${exp}`);
    const html = renderToStaticMarkup(h(Comp, props));
    const form = (html.match(/<form\b[^>]*data-auth-form[^>]*>/) || [''])[0];
    assert(/novalidate=""/i.test(form), `${rel}: the rendered form has no novalidate`);
    if (want.includes('email')) {
      const em = (html.match(/<input[^>]*name="email"[^>]*>/) || [''])[0];
      assert(/type="email"/.test(em) && /inputMode="email"/i.test(em) && /autoComplete="email"/i.test(em), `${rel}: e-mail lost type / inputmode / autocomplete`);
    }
    for (const w of want.filter((x) => x !== 'email')) assert(new RegExp(w.replace('autoComplete', 'autoComplete'), 'i').test(html), `${rel}: ${w} missing`);
    out.push(exp);
  }
  return out.join(', ');
});

// ── V-8 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const SERVER_PINS = {
  // re-pinned 24 Dec 2026 for AUTH-SIGNED-IN-REDIRECT (owner bug): sign-in returns its safe target instead of redirect();
  // the validation in it is unchanged (scripts/test_auth_signed_in_redirect.cjs R-5 pins the change);
  // re-pinned 25 Dec 2026 for OTP-ATTEMPT-LIMIT (owner-approved server change, migration 186): sign-up and the reset request
  // start the new code's try count after their success-shaped answer; validation unchanged (scripts/test_otp_attempt_limit.cjs L-9);
  // re-pinned 26 Dec 2026 for SIGNED-IN-DEVICES (owner decisions 3 + 7): logoutAction signs out this device only and the
  // former global sign-out is signOutEverywhereAction; + the "device-signed-out" notice; validation unchanged
  // (scripts/test_signed_in_devices.cjs V-3 / V-6);
  // re-pinned 1 Jan 2027 for AUTH-SIGNUP-ENUM (owner named OK, D1–D3): signupAction's error answers no longer depend on the
  // address (not reached → send-failed; 500 / 504 / e-mail send limit → check-email); validation unchanged
  // (scripts/test_auth_resil.cjs A-8) (was de3573b27be1554d)
  'app/(site)/auth/actions.ts': '8e9e5e1286e731ce',
  'app/(site)/confirm-age/actions.ts': '98e9c5d5d1acdaa8',
  // PROPOSED re-pin 26 Dec 2026 for ONBOARD-FIX-1 Part B (owner-approved server change, migration 188; owner approval BY NAME
  // before push): both delete paths pass the optional survey, checked by parseSurveyField, into the request; validation
  // unchanged (scripts/test_privacy1_a.cjs PA-03 / PA-04 pin the change)
  'app/(site)/settings/account/delete/confirm/actions.ts': 'da0ac3c7a9ae5df6',
  'lib/auth/messages.ts': '22a483236a746b4f',
  'lib/auth/age-gate.ts': '647648520102c7a5',
};
const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
function serverProblems(srcOf) {
  return Object.entries(SERVER_PINS)
    .filter(([f, pin]) => fp(srcOf(f)) !== pin)
    .map(([f]) => `${f} changed — FORM-VALIDATION-STYLE leaves server validation as it is (re-pin only with an owner-approved server change)`);
}
test('V-8 the server is unchanged (auth / confirm-age / delete actions, server messages, age gate)', () => {
  const why = serverProblems(read);
  assert(!why.length, why.join('\n'));
  mustCatch('a changed auth action', serverProblems((f) => (f === 'app/(site)/auth/actions.ts' ? read(f) + '\n// x' : read(f))));
  return `${Object.keys(SERVER_PINS).length} files pinned · 1/1 negative control caught`;
});

console.log(`FORM-VALIDATION-STYLE: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
