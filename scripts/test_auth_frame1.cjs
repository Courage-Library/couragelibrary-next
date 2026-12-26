#!/usr/bin/env node
/**
 * AUTH-FRAME-1 (AUTH-UI-SPLIT item 0, owner 26 Dec 2026; Step 0 approved incl. exam focus) — offline gate, no network.
 * Owner bug (prod 2c15077): after a password reset the dashboard rendered WITHOUT the student shell. Root cause: the
 * shared site layout (AppShell) chose its frame from the FIRST request's path, and a layout is not re-rendered on a
 * client navigation (or a server-action / middleware redirect inside the same layout) — so leaving an auth page kept the
 * auth frame, and entering / leaving the exam console kept the wrong one. Fix: the frame is chosen by the ROUTE GROUP.
 *   AF-01 the four auth pages (sign-in, sign-up, forgot, set new password) live in app/(auth) and nowhere else; their
 *         layout draws the auth frame (skip link, visitor header only when signed out, the session banner, ONE <main>,
 *         THE auth footer) and never the student shell
 *   AF-02 the exam console pages (mock take, live take) live in app/(exam) and nowhere else; their layout is ONLY
 *         <main data-exam-focus> (no header, footer, sidebar, bottom bar) and reads no session, cookie or header
 *   AF-03 the site shell chooses NO frame from the request path: AppShell has no auth-page or exam-focus branch
 *   AF-04 by route (walking app/ like PAGE-AUTH): every URL in AUTH_FOOTER_PAGES is served from (auth), every URL that
 *         isExamFocus() is served from (exam) — a new auth / exam page added under (site) fails here
 *   AF-05 each new group has its own error boundary and not-found inside its frame
 *   AF-06 wiring: CI offline list (+ self-test) and the CI-SPEED-1 pin
 *   --dom <file> (fixture run, scripts/fixtures/screenshots/targets-frame.cjs): every auth success path lands with exactly
 *         one shell header, one footer and one avatar; signed-out auth pages have the visitor header + THE auth footer;
 *         the console has ONE exam frame and nothing else; the shell is back on the result and the dashboard.
 *         --expect-fail: the "before" file (the old layout) MUST fail — the negative control of the fixture proof.
 * --self-test: NEGATIVE CONTROLS — each mutation must make its check fail.
 * Run: node scripts/test_auth_frame1.cjs [--self-test] [--dom <file> [--expect-fail]]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SELF = process.argv.includes('--self-test');
const domArg = (() => {
  const i = process.argv.indexOf('--dom');
  return i > 0 ? process.argv[i + 1] : null;
})();
const EXPECT_FAIL = process.argv.includes('--expect-fail');

const AUTH_PAGES = ['login', 'signup', 'forgot-password', 'update-password'];
const EXAM_PAGES = ['mock-tests/[id]/take', 'live-tests/[slug]/take'];
const F = {
  authLayout: 'app/(auth)/layout.tsx',
  authFrame: 'components/shell/auth-frame.tsx',
  examLayout: 'app/(exam)/layout.tsx',
  appShell: 'components/shell/app-shell.tsx',
  siteLayout: 'app/(site)/layout.tsx',
  footerLinks: 'lib/site/footer-links.ts',
  studentNav: 'lib/nav/student-nav.ts',
  wf: '.github/workflows/ci-gates.yml',
  pin: 'scripts/ci/ci-speed1-gate-pin.json',
};
for (const g of ['auth', 'exam']) {
  F[`${g}Error`] = `app/(${g})/error.tsx`;
  F[`${g}NotFound`] = `app/(${g})/not-found.tsx`;
}

/** the source view the checks read: real files, or a mutated copy in --self-test */
function loadSources() {
  const src = {};
  for (const [k, rel] of Object.entries(F)) {
    const p = path.join(ROOT, rel);
    src[k] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : null;
  }
  src.pages = appPages();
  return src;
}
function appPages() {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (/^page\.(tsx|ts|jsx|js)$/.test(e.name)) out.push(`${d}/${e.name}`);
    }
  })('app');
  return out;
}
const routeOf = (file) => `/${file.split('/').slice(1, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/')}`;
const groupOf = (file) => file.split('/')[1];
const strip = (s) => (s || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '');

function lists(src) {
  // the two route lists the old frame logic used, read from the source (no TS runtime needed)
  const a = /AUTH_FOOTER_PAGES[^=]*=\s*\[([^\]]*)\]/.exec(src.footerLinks || '');
  const authRoutes = a ? [...a[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  const e = /EXAM_FOCUS_ROUTES[^=]*=\s*\[([\s\S]*?)\];/.exec(src.studentNav || '');
  let examRx = [];
  try {
    examRx = e ? new Function(`return [${e[1]}];`)() : []; // the repo's own regex literals (source, not input)
  } catch {
    examRx = [];
  }
  return { authRoutes, examRx };
}

const CHECKS = {
  'AF-01': (src) => {
    const bad = [];
    for (const p of AUTH_PAGES) {
      if (!src.pages.includes(`app/(auth)/auth/${p}/page.tsx`)) bad.push(`missing app/(auth)/auth/${p}/page.tsx`);
      const elsewhere = src.pages.filter((f) => routeOf(f) === `/auth/${p}` && groupOf(f) !== '(auth)');
      if (elsewhere.length) bad.push(`/auth/${p} also served from ${elsewhere.join(', ')}`);
    }
    const lay = strip(src.authLayout);
    if (!/export default function \w+\(\{ children \}/.test(lay) || !/<AuthFrame>\s*\{children\}\s*<\/AuthFrame>/.test(lay)) bad.push('app/(auth)/layout.tsx must render <AuthFrame>{children}</AuthFrame>');
    const fr = strip(src.authFrame);
    if (!fr) bad.push('components/shell/auth-frame.tsx missing');
    else {
      if ((fr.match(/<main\b/g) || []).length !== 1 || !/<main id="main-content"/.test(fr)) bad.push('auth frame: exactly one <main id="main-content">');
      if ((fr.match(/<AuthFooter\s*\/>/g) || []).length !== 1) bad.push('auth frame: exactly one <AuthFooter />');
      if (/PublicFooter|StudentFooter|StudentShell|nav-student|AppShell/.test(fr)) bad.push('auth frame: no student shell / public or student footer');
      if (!/!signedIn\s*&&\s*<SignedOutHeader/.test(fr)) bad.push('auth frame: the visitor header only when signed out');
      if (!/SessionUnavailableBanner/.test(fr)) bad.push('auth frame: the session banner (AUTH-1 2a) is kept');
      if (!/href="#main-content"/.test(fr)) bad.push('auth frame: the skip link is kept');
    }
    return bad;
  },
  'AF-02': (src) => {
    const bad = [];
    for (const p of EXAM_PAGES) {
      if (!src.pages.includes(`app/(exam)/${p}/page.tsx`)) bad.push(`missing app/(exam)/${p}/page.tsx`);
      const elsewhere = src.pages.filter((f) => routeOf(f) === `/${p}` && groupOf(f) !== '(exam)');
      if (elsewhere.length) bad.push(`/${p} also served from ${elsewhere.join(', ')}`);
    }
    const lay = strip(src.examLayout);
    if (!lay) bad.push('app/(exam)/layout.tsx missing');
    else {
      if ((lay.match(/<main\b/g) || []).length !== 1 || !/<main id="main-content"[^>]*data-exam-focus=""/.test(lay)) bad.push('exam layout: exactly one <main id="main-content" … data-exam-focus="">');
      if (/<header|<footer|<nav|Footer|Header|StudentShell|AppShell/.test(lay)) bad.push('exam layout: no header, footer, nav or shell');
      if (/getAccess|headers\(\)|cookies\(\)|next\/headers|createServerSupabaseClient/.test(lay)) bad.push('exam layout: reads no session, cookie or header');
    }
    return bad;
  },
  'AF-03': (src) => {
    const bad = [];
    const s = strip(src.appShell);
    if (/isAuthFooterPage|AUTH_FOOTER_PAGES|authPage/.test(s)) bad.push('AppShell still has an auth-page branch (frame from the request path)');
    if (/isExamFocus|EXAM_FOCUS_ROUTES|data-exam-focus/.test(s)) bad.push('AppShell still has an exam-focus branch (frame from the request path)');
    if (/<AuthFooter/.test(s)) bad.push('AppShell still draws the auth footer');
    if (!/<AppShell>/.test(strip(src.siteLayout))) bad.push('app/(site)/layout.tsx must keep <AppShell>');
    return bad;
  },
  'AF-04': (src) => {
    const bad = [];
    const { authRoutes, examRx } = lists(src);
    if (authRoutes.length !== 4) bad.push(`AUTH_FOOTER_PAGES not read (got ${authRoutes.length})`);
    if (examRx.length !== 2) bad.push(`EXAM_FOCUS_ROUTES not read (got ${examRx.length})`);
    for (const f of src.pages) {
      const r = routeOf(f).replace(/\[[^\]]+\]/g, 'x');
      if (authRoutes.includes(routeOf(f)) && groupOf(f) !== '(auth)') bad.push(`${f}: an auth page outside (auth)`);
      if (examRx.some((rx) => rx.test(r)) && groupOf(f) !== '(exam)') bad.push(`${f}: an exam console page outside (exam)`);
      if (groupOf(f) === '(auth)' && !authRoutes.includes(routeOf(f))) bad.push(`${f}: (auth) holds only the four auth pages`);
      if (groupOf(f) === '(exam)' && !examRx.some((rx) => rx.test(r))) bad.push(`${f}: (exam) holds only console pages`);
    }
    return bad;
  },
  'AF-05': (src) => {
    const bad = [];
    for (const g of ['auth', 'exam']) {
      if (!/^"use client";/.test(src[`${g}Error`] || '') || !/ErrorContent/.test(src[`${g}Error`] || '')) bad.push(`app/(${g})/error.tsx: the shared ErrorContent boundary`);
      if (!/NotFoundContent/.test(src[`${g}NotFound`] || '')) bad.push(`app/(${g})/not-found.tsx: the shared NotFoundContent`);
    }
    return bad;
  },
  'AF-06': (src) => {
    const bad = [];
    if (!/q AUTH-FRAME-1 node scripts\/test_auth_frame1\.cjs \|\| fail=1/.test(src.wf || '')) bad.push('not in the CI offline list');
    if (!/q AUTH-FRAME-1-SELFTEST node scripts\/test_auth_frame1\.cjs --self-test \|\| fail=1/.test(src.wf || '')) bad.push('self-test not in the CI offline list');
    let pin = [];
    try {
      pin = JSON.parse(src.pin || '[]');
    } catch {
      /* reported below */
    }
    const names = Array.isArray(pin) ? pin : Object.values(pin).flat();
    if (!names.includes('AUTH-FRAME-1') || !names.includes('AUTH-FRAME-1-SELFTEST')) bad.push('not in the CI-SPEED-1 pin');
    return bad;
  },
};

// ------------------------------------------------------------------ the fixture DOM proof (--dom)
const APP = { studentTop: 1, shellHeader: 1, visitorHeader: 0, footer: 1, footerStudent: 1, avatar: 1, examFrame: 0 };
const AUTH_IN = { studentTop: 0, shellHeader: 0, visitorHeader: 0, footer: 1, footerAuth: 1, avatar: 0, examFrame: 0 };
const AUTH_OUT = { studentTop: 0, shellHeader: 1, visitorHeader: 1, footer: 1, footerAuth: 1, avatar: 0, examFrame: 0 };
const EXAM = { studentTop: 0, shellHeader: 0, visitorHeader: 0, footer: 0, avatar: 0, examFrame: 1 };
const EXPECT = {
  'signin-password': [APP, /^\/(dashboard|onboarding)/],
  'signin-google': [APP, /^\/(dashboard|onboarding)/],
  'signup-code': [APP, /^\/(dashboard|onboarding)/],
  'reset-code': [AUTH_IN, /^\/auth\/update-password/],
  'reset-update~update-password': [AUTH_IN, /^\/auth\/update-password/],
  'reset-update': [AUTH_OUT, /^\/auth\/login\?m=password-updated/],
  'reset-back-link~update-password': [AUTH_IN, /^\/auth\/update-password/],
  'reset-back-link': [APP, /^\/dashboard/],
  'reset-footer-help': [APP, /^\/help/],
  'signedin-direct-login': [APP, /^\/dashboard/],
  'visitor-to-login': [AUTH_OUT, /^\/auth\/login/],
  'exam-entry~instructions': [APP, /^\/mock-tests\/[^/]+$/],
  'exam-entry': [EXAM, /^\/mock-tests\/[^/]+\/take/],
  'exam-exit~take': [EXAM, /^\/mock-tests\/[^/]+\/take/],
  'exam-exit~result': [APP, /^\/mock-tests\/[^/]+\/result/],
  'exam-exit': [APP, /^\/dashboard/],
};
function checkDom(dom) {
  const bad = [];
  for (const [name, [want, url]] of Object.entries(EXPECT)) {
    for (const vp of ['phone', 'desktop']) {
      const got = dom[`${name}-${vp}`];
      if (!got) {
        bad.push(`${name}-${vp}: no record`);
        continue;
      }
      if (!url.test(got.url)) bad.push(`${name}-${vp}: landed on ${got.url}`);
      for (const [k, v] of Object.entries(want)) if (got[k] !== v) bad.push(`${name}-${vp}: ${k} ${got[k]} (want ${v})`);
    }
  }
  return bad;
}

// ------------------------------------------------------------------ run
function runAll(src) {
  const out = {};
  for (const [id, fn] of Object.entries(CHECKS)) out[id] = fn(src);
  return out;
}

if (domArg) {
  const dom = JSON.parse(fs.readFileSync(path.resolve(domArg), 'utf8'));
  const bad = checkDom(dom);
  if (EXPECT_FAIL) {
    // the negative control: the old layout must break at least one auth landing AND one exam landing
    const authBroken = bad.some((b) => /^(reset-back-link|reset-footer-help|visitor-to-login|signin|signup|signedin)/.test(b));
    const examBroken = bad.some((b) => /^exam-/.test(b));
    console.log(bad.map((b) => `  expected-fail: ${b}`).join('\n'));
    if (authBroken && examBroken) {
      console.log(`AUTH-FRAME-1 DOM NEGATIVE CONTROL: PASS (${bad.length} frame faults in the old layout, auth and exam)`);
      process.exit(0);
    }
    console.log(`AUTH-FRAME-1 DOM NEGATIVE CONTROL: FAIL (auth broken ${authBroken}, exam broken ${examBroken})`);
    process.exit(1);
  }
  for (const b of bad) console.log(`FAIL DOM ${b}`);
  console.log(bad.length ? `AUTH-FRAME-1 DOM: FAIL (${bad.length})` : `AUTH-FRAME-1 DOM: PASS (${Object.keys(EXPECT).length} landings × 2 viewports)`);
  process.exit(bad.length ? 1 : 0);
}

const src = loadSources();
if (!SELF) {
  const res = runAll(src);
  let fails = 0;
  for (const [id, bad] of Object.entries(res)) {
    if (bad.length) {
      fails++;
      for (const b of bad) console.log(`FAIL ${id} ${b}`);
    } else console.log(`PASS ${id}`);
  }
  console.log(fails ? `AUTH-FRAME-1: ${Object.keys(res).length - fails}/${Object.keys(res).length} passed` : `AUTH-FRAME-1: ${Object.keys(res).length}/${Object.keys(res).length} passed`);
  process.exit(fails ? 1 : 0);
}

// ------------------------------------------------------------------ --self-test: negative controls
const clone = () => ({ ...src, pages: src.pages.slice() });
const goodDom = () => {
  const d = {};
  for (const [name, [want, url]] of Object.entries(EXPECT)) {
    const sample = { 'signin-password': '/dashboard', 'signin-google': '/dashboard', 'signup-code': '/dashboard', 'reset-update': '/auth/login?m=password-updated', 'visitor-to-login': '/auth/login', 'reset-footer-help': '/help', 'exam-entry~instructions': '/mock-tests/m1', 'exam-exit~result': '/mock-tests/a1/result' }[name]
      || (url.source.includes('take') ? '/mock-tests/a1/take' : url.source.includes('update-password') ? '/auth/update-password' : '/dashboard');
    for (const vp of ['phone', 'desktop']) d[`${name}-${vp}`] = { url: sample, footerPublic: 0, main: 1, examConsole: 0, footerAuth: 0, footerStudent: 0, ...want };
  }
  return d;
};
const NC = [
  ['AF-01', 'an auth page back under (site)', (s) => { s.pages.push('app/(site)/auth/login/page.tsx'); }],
  ['AF-01', 'an auth page missing from (auth)', (s) => { s.pages = s.pages.filter((f) => f !== 'app/(auth)/auth/signup/page.tsx'); }],
  ['AF-01', 'the auth frame draws the student shell', (s) => { s.authFrame += '\nconst x = <StudentShell />;'; }],
  ['AF-01', 'the auth frame draws two footers', (s) => { s.authFrame = s.authFrame.replace('<AuthFooter />', '<AuthFooter /><AuthFooter />'); }],
  ['AF-01', 'the visitor header for a signed-in visitor', (s) => { s.authFrame = s.authFrame.replace('!signedIn && <SignedOutHeader', '<SignedOutHeader'); }],
  ['AF-02', 'a console page back under (site)', (s) => { s.pages.push('app/(site)/mock-tests/[id]/take/page.tsx'); }],
  ['AF-02', 'the exam layout reads the session', (s) => { s.examLayout = 'import { getAccess } from "@/lib/auth/access";\n' + s.examLayout; }],
  ['AF-02', 'the exam layout draws a header', (s) => { s.examLayout = s.examLayout.replace('<main ', '<header /><main '); }],
  ['AF-03', 'AppShell picks the auth frame by path again', (s) => { s.appShell += '\nconst authPage = isAuthFooterPage(pathname);'; }],
  ['AF-03', 'AppShell picks the exam frame by path again', (s) => { s.appShell += '\nif (isExamFocus(pathname)) {}'; }],
  ['AF-04', 'a new auth route added to the list but served from (site)', (s) => { s.footerLinks = s.footerLinks.replace('"/auth/update-password"', '"/auth/update-password", "/auth/welcome"'); s.pages.push('app/(site)/auth/welcome/page.tsx'); }],
  ['AF-04', 'a non-auth page in (auth)', (s) => { s.pages.push('app/(auth)/help/page.tsx'); }],
  ['AF-04', 'a non-console page in (exam)', (s) => { s.pages.push('app/(exam)/mock-tests/[id]/result/page.tsx'); }],
  ['AF-05', 'no error boundary in (exam)', (s) => { s.examError = null; }],
  ['AF-05', 'no not-found in (auth)', (s) => { s.authNotFound = null; }],
  ['AF-06', 'gate missing from the CI list', (s) => { s.wf = s.wf.replace('q AUTH-FRAME-1 node', 'q AUTH-FRAME-X node'); }],
  ['AF-06', 'gate missing from the pin', (s) => { s.pin = s.pin.replace('"AUTH-FRAME-1-SELFTEST"', '"AUTH-FRAME-X"'); }],
];
const DOM_NC = [
  ['two shell headers after sign-in', (d) => { d['signin-password-desktop'].shellHeader = 2; }],
  ['no avatar after the reset back-link (the owner bug)', (d) => { Object.assign(d['reset-back-link-phone'], { studentTop: 0, shellHeader: 0, avatar: 0, footerStudent: 0, footerAuth: 1 }); }],
  ['the public footer on Sign in after client navigation', (d) => { Object.assign(d['visitor-to-login-desktop'], { footerAuth: 0 }); }],
  ['the student shell around the console', (d) => { Object.assign(d['exam-entry-desktop'], { studentTop: 1, shellHeader: 1, avatar: 1, examFrame: 0 }); }],
  ['no shell on the result after the console', (d) => { Object.assign(d['exam-exit~result-phone'], { studentTop: 0, shellHeader: 0, avatar: 0, examFrame: 1 }); }],
  ['a landing not recorded', (d) => { delete d['signup-code-phone']; }],
  ['landed on the wrong page', (d) => { d['reset-back-link-desktop'].url = '/auth/login'; }],
];
let ok = 0;
let total = 0;
const base = runAll(src);
for (const [id, bad] of Object.entries(base)) if (bad.length) console.log(`note: ${id} fails on the real tree (${bad[0]}) — its controls below are not meaningful until it passes`);
for (const [id, label, mutate] of NC) {
  total++;
  const s = clone();
  mutate(s);
  const fired = CHECKS[id](s).length > 0 && base[id].length === 0;
  if (fired) ok++;
  console.log(`${fired ? 'PASS' : 'FAIL'} NC ${id} ${label}`);
}
if (checkDom(goodDom()).length) {
  console.log(`FAIL NC DOM the good sample itself fails: ${checkDom(goodDom())[0]}`);
  total++;
} else {
  for (const [label, mutate] of DOM_NC) {
    total++;
    const d = goodDom();
    mutate(d);
    const fired = checkDom(d).length > 0;
    if (fired) ok++;
    console.log(`${fired ? 'PASS' : 'FAIL'} NC DOM ${label}`);
  }
}
console.log(`AUTH-FRAME-1 SELF-TEST: ${ok}/${total} negative controls fired`);
process.exit(ok === total ? 0 : 1);
