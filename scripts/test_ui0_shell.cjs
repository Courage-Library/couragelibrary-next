#!/usr/bin/env node
/**
 * UI0-SHELL gate (UI-0 FOUNDATION, owner-approved 31 Dec 2026, "calm study desk") — offline, no network, no DB.
 *   SH-1 nav data: phone bar = exactly Today · Practice · Mocks · Learn (Practice only while practice is on); the phone part
 *        of the avatar sheet = Current Affairs · Mistake Vault; sidebar = Today · Practice · Mocks · Learn · Current Affairs ·
 *        Mistake Vault; no Progress / /performance link (no live route) and no coins link
 *   SH-2 active item: /plan → Today; /mistakes + /memory-lock → Mistake Vault in the sidebar and Today on the phone bar;
 *        Current Affairs lights no phone tab
 *   SH-3 the rendered shell (real StudentShell): 4 tabs, no "More" sheet, no coin balance, Current Affairs + Mistake Vault
 *        as phone-only (sheet-only) avatar-sheet links, aria-current on the right tab / item
 *   SH-4 CSS: tab targets >= 48 px; sidebar from 1024 px with the bar hidden; a lesson with text hides the phone bar
 *        (phones only) — the hook is the lesson renderer's root (data-lesson-blocks), drawn only with a body (the lesson view
 *        and the renderer are byte-pinned by ADMIN-UX-9, so neither is edited); the shell stylesheet has no "More" rules
 *   SH-5 no shell on exam / test / session routes: every /take page lives in app/(exam), every practice / Memory Lock /
 *        drill session page in app/(focus); neither group's layouts import the student shell, AppShell, a header or a
 *        footer; each focus session has the FocusFrame with its one way out
 *   SH-6 the shell's client script: still the only client code of the shell, no "More" handling left, imports only
 *        activeStudentKey from the nav rules (its bytes are measured by ROUTE-JS-BUDGET on the build)
 *   SH-7 negative controls
 * Run: node scripts/test_ui0_shell.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, read, loadTs, render, h, runner, assert, mut, controls, walk } = require('./lib/ui0-harness.cjs');

const SN_REL = 'lib/nav/student-nav.ts';
const SS_REL = 'components/nav/student-shell.tsx';
const EN_REL = 'components/nav/student-nav-enhancer.tsx';
const CSS_REL = 'app/nav-student.css';
const LESSON_REL = 'components/learning/master-lesson-page.tsx';
const SRC = { sn: read(SN_REL), ss: read(SS_REL), en: read(EN_REL), css: read(CSS_REL), lesson: read(LESSON_REL) };
const L = loadTs('content/nav/labels.ts');
const R = runner('UI0-SHELL — the student shell: 4 tabs on phones, sidebar on desktop, no shell on exam / session routes');

// ------------------------------------------------------------------ SH-1
function checkNavData(sn = SRC.sn) {
  const SN = loadTs(SN_REL, sn);
  const on = { practice: true, payments: false, paywall: false };
  const off = { ...on, practice: false };
  const bar = SN.bottomItems(L.NAV_EN, on, true);
  const tabs = bar.tabs.map((i) => `${i.key}:${i.label}`).join(' · ');
  assert(tabs === 'home:Today · practice:Practice · mocks:Mocks · learn:Learn', `phone bar = ${tabs}`);
  const tabsOff = SN.bottomItems(L.NAV_EN, off, true).tabs.map((i) => i.key).join(',');
  assert(tabsOff === 'home,mocks,learn', `practice off → ${tabsOff}`);
  assert(bar.tabs.every((i) => ['/dashboard', '/practice', '/mock-tests', '/learn'].includes(i.href)), 'a tab points elsewhere');
  const sheet = (bar.sheet || []).map((i) => `${i.key}:${i.href}`).join(',');
  assert(sheet === 'currentAffairs:/current-affairs,mistakeVault:/mistakes', `phone sheet = ${sheet}`);
  assert(!('more' in bar), 'the phone bar still has a "More" list');
  const side = SN.studentItems(L.NAV_EN, on, true).map((i) => i.key).join(',');
  assert(side === 'home,practice,mocks,learn,currentAffairs,mistakeVault', `sidebar = ${side}`);
  assert(SN.studentItems(L.NAV_EN, on, true)[0].label === 'Today', 'the first sidebar item is not "Today"');
  const all = [...bar.tabs, ...(bar.sheet || []), ...SN.studentItems(L.NAV_EN, on, true)];
  assert(!all.some((i) => /performance|achievements|wallet|store|progress/i.test(i.href)), 'a link to a page with no live feature (Progress / coins)');
  return `bar ${tabs}; sheet CA + Vault; sidebar 6 items`;
}
R.test('SH-1 nav data: 4 tabs, phone sheet, sidebar', () => checkNavData());

// ------------------------------------------------------------------ SH-2
function checkActive(sn = SRC.sn) {
  const SN = loadTs(SN_REL, sn);
  const want = { '/dashboard': 'home', '/plan': 'home', '/practice': 'practice', '/mock-tests/x/result': 'mocks', '/learn/a/b': 'learn', '/hi/learn/a': 'learn', '/current-affairs': 'currentAffairs', '/mistakes': 'mistakeVault', '/mistakes/drill': 'mistakeVault', '/memory-lock': 'mistakeVault', '/profile': null };
  for (const [p, k] of Object.entries(want)) assert(SN.activeStudentKey(p) === k, `${p} → ${SN.activeStudentKey(p)} (want ${k})`);
  assert(SN.tabLights('home').split(',').includes('mistakeVault'), 'Mistake Vault does not light Today on the phone bar');
  for (const k of ['practice', 'mocks', 'learn']) assert(SN.tabLights(k) === k, `${k} lights more than itself`);
  assert(!['home', 'practice', 'mocks', 'learn'].some((k) => SN.tabLights(k).split(',').includes('currentAffairs')), 'Current Affairs lights a phone tab');
  return `${Object.keys(want).length} paths`;
}
R.test('SH-2 active item: plan → Today, vault / memory lock → Vault (sidebar) + Today (bar), CA → no tab', () => checkActive());

// ------------------------------------------------------------------ SH-3
function renderShell(pathname, o = {}) {
  const SN = loadTs(SN_REL, o.sn ?? SRC.sn);
  const stubs = { '@/app/(site)/auth/actions': { logoutAction: async () => {} }, './student-nav-enhancer': { StudentNavEnhancer: () => null }, './coin-balance': { CoinBalance: () => h('a', { 'data-testid': 'header-coins', href: '/wallet' }, 'coins') }, '@/lib/nav/student-nav': SN };
  const SS = loadTs(SS_REL, o.ss ?? SRC.ss, stubs);
  const props = { t: L.NAV_EN, account: { name: 'Asha Verma', isStaff: false, profile: true, settings: true }, flags: { practice: true, payments: false }, paywall: Promise.resolve(false), pathname, footer: h('footer', null, 'f'), children: h('h1', null, 'Page') };
  return render(h(SS.StudentShell, props));
}
const between = (html, start, end) => {
  const i = html.indexOf(start);
  assert(i >= 0, `missing ${start}`);
  const j = html.indexOf(end, i);
  return html.slice(i, j < 0 ? undefined : j);
};
function checkRender(o = {}) {
  const html = renderShell('/mistakes', o);
  const bar = between(html, 'data-student-bar=""', '</nav>');
  const tabs = [...bar.matchAll(/class="cl-ss__tab"[^>]*data-student-key="([a-zA-Z]+)"/g)].map((m) => m[1]);
  assert(tabs.join(',') === 'home,practice,mocks,learn', `bar tabs = ${tabs.join(',')}`);
  assert(!/data-more-menu|data-more-toggle/.test(html), 'the "More" sheet is still rendered');
  assert(!/header-coins|\/wallet|cl-ss__coins/.test(html), 'a coin balance / wallet link in the shell');
  assert(/data-student-key="home"[^>]*data-student-keys="home,mistakeVault"/.test(bar) && /aria-current="page"[^>]*data-student-key="home"/.test(bar), 'on /mistakes the Today tab is not current');
  const side = between(html, 'class="cl-ss__nav"', '</nav>');
  assert(/aria-current="page"[^>]*data-student-key="mistakeVault"/.test(side), 'on /mistakes the sidebar Mistake Vault is not current');
  const sheetOnly = [...html.matchAll(/<li class="cl-ss__sheet-only"><a[^>]*data-student-key="([a-zA-Z]+)"/g)].map((m) => m[1]);
  assert(sheetOnly.join(',') === 'currentAffairs,mistakeVault', `phone-only sheet links = ${sheetOnly.join(',') || 'none'}`);
  assert(!/\/performance|\/achievements/.test(html), 'a Progress link while no Progress page exists');
  const ca = renderShell('/current-affairs', o);
  assert(!/aria-current="page"/.test(between(ca, 'data-student-bar=""', '</nav>')), 'Current Affairs lights a phone tab');
  const plan = renderShell('/plan', o);
  assert(/aria-current="page"[^>]*data-student-key="home"/.test(between(plan, 'data-student-bar=""', '</nav>')), '/plan does not light Today');
  return 'rendered: 4 tabs, sheet CA + Vault, no More, no coins';
}
R.test('SH-3 rendered shell: 4 tabs, no More, no coins, phone sheet links, current items', () => checkRender());

// ------------------------------------------------------------------ SH-4
const block = (css, sel) => {
  const re = new RegExp(`(^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
  const m = css.match(re);
  return m ? m[2] : null;
};
const media = (css, q) => {
  const i = css.indexOf(`@media (${q})`);
  if (i < 0) return '';
  let depth = 0;
  for (let j = css.indexOf('{', i); j < css.length; j++) {
    if (css[j] === '{') depth++;
    else if (css[j] === '}' && --depth === 0) return css.slice(i, j + 1);
  }
  return '';
};
function checkCss(css = SRC.css, lesson = SRC.lesson) {
  const tab = block(css, '.cl-ss__tab');
  assert(tab, 'no .cl-ss__tab rule');
  const mh = Number((tab.match(/min-height:\s*(\d+)px/) || [])[1]);
  assert(mh >= 48, `phone tab target ${mh || '?'} px < 48 px`);
  const desk = media(css, 'min-width: 1024px');
  assert(desk && /\.cl-ss__side\s*\{[^}]*display:\s*flex/.test(desk), 'the sidebar does not show from 1024 px');
  assert(/\.cl-ss__bar[\s,][^{]*\{[^}]*display:\s*none/.test(desk), 'the bottom bar is not hidden from 1024 px');
  const phone = media(css, 'max-width: 1023.98px');
  assert(/\.cl-ss:has\(\[data-lesson-blocks\]\)\s*\.cl-ss__bar\s*\{\s*display:\s*none/.test(phone), 'reading mode does not hide the phone bar (phones only)');
  assert(!/data-lesson-blocks/.test(desk), 'reading mode touches the desktop sidebar (owner: sidebar stays on desktop)');
  assert(!/cl-ss__more|cl-ss__coins/.test(css), 'old "More" / coin rules left in the shell stylesheet');
  assert(/\) : page\.body && lessonId \? \(/.test(lesson) && (lesson.match(/<LessonBlocksRenderer /g) || []).length === 1 && /<div className="space-y-4" data-lesson-blocks="">/.test(read('components/learning/lesson-blocks-renderer.tsx')), 'the renderer (data-lesson-blocks) is not drawn only for a lesson with text (reading-mode hook)');
  return `tab ${mh} px; sidebar >= 1024 px; reading mode phones only`;
}
R.test('SH-4 CSS: 48 px tabs, sidebar from 1024 px, reading mode hides the phone bar only', () => checkCss());

// ------------------------------------------------------------------ SH-5
const routeOf = (rel) => '/' + rel.replace(/^app\//, '').replace(/\/page\.tsx$/, '').split('/').filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/');
const groupOf = (rel) => (rel.match(/^app\/(\([^)/]+\))\//) || [])[1] || '';
const FOCUS_ROUTES = [/^\/practice\/session$/, /^\/memory-lock\/session$/, /^\/mistakes\/drill$/];
const SHELL_IMPORT = /StudentShell|AppShell|StudentFooter|PublicFooter|VisitorHeader|SignedOutHeader|PublicShell|components\/shell\/app-shell|components\/nav\//;
function checkNoShell(files = walk('app', /^page\.tsx$/), readFn = read) {
  const pages = files.filter((f) => !/fixture/.test(f));
  const take = pages.filter((f) => /\/take$/.test(routeOf(f)));
  const focus = pages.filter((f) => FOCUS_ROUTES.some((r) => r.test(routeOf(f))));
  assert(take.length >= 2, `only ${take.length} /take pages found`);
  assert(focus.length === 3, `${focus.length} focus session pages (want practice / memory lock / drill)`);
  for (const f of take) assert(groupOf(f) === '(exam)', `${f}: an exam / test page outside app/(exam)`);
  for (const f of focus) assert(groupOf(f) === '(focus)', `${f}: a session page outside app/(focus) (it would get the student shell)`);
  const layouts = walk('app/(exam)', /^layout\.tsx$/).concat(walk('app/(focus)', /^layout\.tsx$/));
  assert(layouts.some((l) => l === 'app/(focus)/layout.tsx') && layouts.some((l) => l === 'app/(exam)/layout.tsx'), 'a group layout is missing');
  for (const l of layouts) assert(!SHELL_IMPORT.test(readFn(l)), `${l} imports a shell / header / footer`);
  for (const f of focus) {
    const seg = f.replace(/page\.tsx$/, 'layout.tsx');
    assert(fs.existsSync(path.join(ROOT, seg)) && /<FocusFrame exitHref="\/[a-z-]+" exitLabel="[^"]+">/.test(readFn(seg)), `${seg}: no FocusFrame with its way out`);
  }
  return `${take.length} /take pages in (exam); ${focus.length} sessions in (focus)`;
}
R.test('SH-5 no shell on exam / test / session routes (route groups, frames)', () => checkNoShell());

// ------------------------------------------------------------------ SH-6
function checkEnhancer(en = SRC.en, ss = SRC.ss) {
  assert(/^"use client";/.test(en), 'the enhancer is not the client part');
  assert(!/data-more|"more"|moreKeys/.test(en), 'the enhancer still handles a "More" sheet');
  const imports = [...en.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert(imports.join(',') === 'react,next/navigation,@/lib/nav/student-nav,@/lib/ui/nav-prefs', `enhancer imports ${imports.join(',')}`);
  assert(/import \{ activeStudentKey \} from "@\/lib\/nav\/student-nav";/.test(en), 'the enhancer pulls more than activeStudentKey from the nav rules');
  assert(!/^"use client"/.test(ss) && !/CoinBalance|coin-balance/.test(ss), 'the shell became client code or still renders the coin balance');
  return 'one client piece, no More code';
}
R.test('SH-6 the shell client script: one piece, no "More" code, minimal imports', () => checkEnhancer());

// ------------------------------------------------------------------ SH-7
R.test('SH-7 negative controls', () =>
  controls([
    ['5 tabs (Results back as a tab)', () => checkNavData(mut(SRC.sn, '  if (learnReady) tabs.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });', '  if (learnReady) tabs.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });\n  tabs.push({ key: "currentAffairs", href: "/current-affairs", label: t.currentAffairs, icon: "current-affairs" });'))],
    ['old order (Learn second)', () => checkNavData(mut(mut(SRC.sn, '  if (learnReady) tabs.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });\n', ''), '  const tabs: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.today, icon: "home" }];\n', '  const tabs: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.today, icon: "home" }];\n  if (learnReady) tabs.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });\n'))],
    ['"Home" label back', () => checkNavData(mut(SRC.sn, 'const tabs: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.today', 'const tabs: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.home'))],
    ['/plan lights nothing', () => checkActive(mut(SRC.sn, 'if (under("/dashboard") || under("/plan")) return "home";', 'if (under("/dashboard")) return "home";'))],
    ['Vault does not light Today on phones', () => checkActive(mut(SRC.sn, 'return key === "home" ? "home,mistakeVault" : key;', 'return key;'))],
    ['"More" sheet rendered again', () => checkRender({ ss: mut(SRC.ss, '      </nav>\n      <StudentNavEnhancer />', '        <details className="cl-ss__more" data-more-menu=""><summary data-more-toggle="">More</summary></details>\n      </nav>\n      <StudentNavEnhancer />') })],
    ['coin balance back in the top bar', () => checkRender({ ss: mut(mut(SRC.ss, '          <span className="cl-ss__sp" />\n', '          <span className="cl-ss__sp" />\n          <CoinBalance enabled />\n'), 'import { StudentNavEnhancer } from "./student-nav-enhancer";\n', 'import { StudentNavEnhancer } from "./student-nav-enhancer";\nimport { CoinBalance } from "./coin-balance";\n') })],
    ['sheet links not phone-only', () => checkRender({ ss: mut(SRC.ss, '                  <li key={it.key} className="cl-ss__sheet-only">', '                  <li key={it.key}>') })],
    ['44 px tabs', () => checkCss(mut(SRC.css, '  min-height: 56px;\n  font-size: 11px;', '  min-height: 44px;\n  font-size: 11px;'))],
    ['sidebar from 1280 px', () => checkCss(SRC.css.replace('@media (min-width: 1024px)', '@media (min-width: 1280px)'))],
    ['reading mode removed', () => checkCss(mut(SRC.css, '  .cl-ss:has([data-lesson-blocks]) .cl-ss__bar {\n    display: none;\n  }\n', ''))],
    ['renderer drawn without a lesson body', () => checkCss(SRC.css, mut(SRC.lesson, ') : page.body && lessonId ? (', ') : lessonId ? ('))],
    ['a session page back under (site)', () => checkNoShell(walk('app', /^page\.tsx$/).map((f) => f.replace('app/(focus)/practice/session/', 'app/' + '(site)/practice/session/')), (f) => read(f))],
    ['the focus layout renders the shell', () => checkNoShell(undefined, (f) => (f === 'app/(focus)/layout.tsx' ? `import { AppShell } from "@/components/shell/app-shell";\n${read(f)}` : read(f)))],
    ['a session without its way out', () => checkNoShell(undefined, (f) => (f === 'app/(focus)/mistakes/drill/layout.tsx' ? read(f).replace('<FocusFrame exitHref="/mistakes"', '<FocusFrame') : read(f)))],
    ['enhancer handles "More" again', () => checkEnhancer(mut(SRC.en, '    const offs = (["account"] as const).map((kind) => {', '    const offs = (["account", "more"] as const).map((kind) => {'))],
  ])
);

R.done('UI0-SHELL');
