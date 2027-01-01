#!/usr/bin/env node
/**
 * ONBOARD-FIX-1 Part A (owner-approved Step 0 + decisions, 25 Dec 2026; settings mockup v4, artifact 24zCnfm7N8xaFBXXBNmu1h)
 * — offline gate (no network, no DB). UI only: no migration, no flag, no auth / payment change.
 *   OF-01 ONE shell: /settings/* and /profile render inside THE app shell on a direct load AND after a client navigation —
 *         no settings frame chosen from the request path (AppShell), no nested layout under /settings or /profile, and the
 *         pages / window / profile draw no <header>, <footer> or <main> of their own; ONE avatar = the Courage animal
 *   OF-02 routes: one Settings page (optional catch-all) + the popup (intercepting /settings and /settings/<one section>
 *         only — the delete screens can never open as a popup); the empty slot default; the site layout passes the slot;
 *         the popup hides itself off Settings URLs; the PRIVACY-1 delete pages untouched
 *   OF-03 URL table (pure): every category, every old sub-page (deep link → category + popup), /settings/avatar → Profile
 *         with Edit profile, unknown → 404, the delete paths are not window paths
 *   OF-04 window behaviour: Esc / cross / outside tap close; the page Esc yields to an open popup; desktop REPLACES (one
 *         Back closes), phones PUSH (Back = the list); phone full screen; popups = bottom sheet on phones; close labelled
 *   OF-05 copy: "Courage ID" — no "username" in student-facing text (Settings, Profile, the menu, USERNAME_COPY)
 *   OF-06 avatar menu: avatar + name + @Courage ID linking to Profile; Settings / Help with icons (UI-1 TODAY, 1 Jan 2027:
 *         no separate Profile item — the name row is the Profile link); Sign out unchanged; NO language control
 *   OF-07 Delete flow: 4 questions (fixed codes), Next needs an answer, Skip / Previous; "Are you sure?" needs the tick;
 *         the final button keeps today's behaviour (the e-mail request while deletion is off; PRIVACY-1's block when on)
 *   OF-08 Preparation: the only exam cannot be removed; add up to MAX_EXAMS; study time = the presets + the own-time
 *         stepper (Part B, migration 187: 10–600 in 5-minute steps)
 *         (stepOwnTime pinned); no native date picker; logos
 *   OF-09 a11y: every icon-only button has an aria-label (Edit profile pencil, exam ⋯, close crosses)
 *   OF-10 display name: cleaned on the server (1–40 letters, spaces . ' -), the hint "Not shown to other students.", the
 *         public profile still shows only Courage ID + month joined
 *   OF-11 form errors: the approved FORM-VALIDATION style (FieldError / FormError / FIELD_ERROR_CLASS), forms noValidate
 *   OF-12 NOT TO CHANGE (against the fixed base 9727abda): the signed-in URL list, the middleware, migrations, wrangler
 *         switches (deletion / payments), the PRIVACY-1 screens, auth pages, public profile, payments.
 *         LANE-ONLY (--lane; owner 25 Dec 2026): it needs the lane's base commit, which CI's shallow checkout does not
 *         have (push run 51735297671 failed on it), and later lanes change these paths on purpose (Part B adds
 *         migrations). Run with --lane before the release push (PASS before 42cd223e). Its negative controls stay in
 *         --self-test. Backlog CI-SHALLOW-SAFE.
 *   OF-13 wiring: CI offline list (+ self-test) and the CI-SPEED-1 pin
 * --self-test: NEGATIVE CONTROLS — each mutation must make its check fail.
 * Run: node scripts/test_onboard_fix1.cjs [--self-test] [--lane]
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const SELF = process.argv.includes('--self-test');
const LANE = process.argv.includes('--lane');
const BASE = '9727abda'; // the lane's fixed base (main when ONBOARD-FIX-1 started)

const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (m, filename) => m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
const SEC = require(path.join(ROOT, 'lib/settings/sections.ts'));
const SURVEY = require(path.join(ROOT, 'lib/settings/delete-survey.ts'));
const SP = require(path.join(ROOT, 'lib/settings/study-plan.ts'));
const NAV = require(path.join(ROOT, 'lib/settings/nav.ts'));
const USER = require(path.join(ROOT, 'lib/profile/username.ts'));
const SCHEMA = require(path.join(ROOT, 'lib/onboarding/schema.ts'));

const F = {
  shell: 'components/shell/app-shell.tsx',
  studentShell: 'components/nav/student-shell.tsx',
  studentNav: 'lib/nav/student-nav.ts',
  siteLayout: 'app/(site)/layout.tsx',
  page: 'app/(site)/settings/[[...section]]/page.tsx',
  popup: 'app/(site)/@modal/(.)settings/page.tsx',
  popupSection: 'app/(site)/@modal/(.)settings/[section]/page.tsx',
  slotDefault: 'app/(site)/@modal/default.tsx',
  route: 'components/settings/settings-route.tsx',
  window: 'components/settings/settings-window.tsx',
  popupUi: 'components/settings/popup.tsx',
  account: 'components/settings/panes/account-pane.tsx',
  prep: 'components/settings/panes/preparation-pane.tsx',
  privacy: 'components/settings/panes/privacy-pane.tsx',
  other: 'components/settings/panes/other-panes.tsx',
  deleteFlow: 'components/settings/delete-flow.tsx',
  danger: 'components/settings/danger-zone.tsx',
  profilePage: 'app/(site)/profile/page.tsx',
  profileView: 'components/settings/profile-view.tsx',
  editProfile: 'components/settings/edit-profile.tsx',
  usernameForm: 'components/settings/username-form.tsx',
  copy: 'content/settings.ts',
  username: 'lib/profile/username.ts',
  actions: 'app/(site)/settings/actions.ts',
  publicProfile: 'lib/profile/server.ts',
  ci: '.github/workflows/ci-gates.yml',
  pin: 'scripts/ci/ci-speed1-gate-pin.json',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, exists(f) ? read(f) : '']));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');
const settingsFiles = () => {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (/\.tsx?$/.test(e.name)) out.push([`${d}/${e.name}`, read(`${d}/${e.name}`)]);
    }
  })('components/settings');
  return out;
};
const git = (args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

// ---------------------------------------------------------------- checks (pure over sources → problem list)
function of01(S = SRC, files = { settingsLayout: exists('app/(site)/settings/layout.tsx'), profileLayout: exists('app/(site)/profile/layout.tsx'), chrome: exists('components/settings/settings-chrome.tsx') || exists('components/settings/settings-top-bar.tsx') }) {
  const p = [];
  const shell = noComments(S.shell);
  if (/isSettingsFocus|SettingsChrome|SettingsTopBar|pathname\.startsWith\("\/settings|pathname === "\/profile"/.test(shell + noComments(S.studentNav))) p.push('AppShell picks a Settings / Profile frame from the request path (a layout does not re-render on client navigation)');
  if (files.settingsLayout || files.profileLayout) p.push('a nested layout under /settings or /profile (a second frame)');
  if (files.chrome) p.push('the old settings chrome / top bar is back');
  for (const k of ['page', 'popup', 'popupSection', 'route', 'window', 'profilePage', 'profileView', 'account', 'prep', 'privacy', 'other']) {
    if (/<(header|footer|main)\b|StudentFooter|SiteFooter|SiteHeader|AppShell/.test(noComments(S[k]))) p.push(`${F[k]}: draws its own header / footer / main (the shell draws ONE)`);
  }
  if (!/return \(\s*<AppShell>\s*\{children\}\s*\{modal\}\s*<\/AppShell>\s*\);/.test(S.siteLayout)) p.push('the site layout: AppShell around the page AND the popup slot');
  // one avatar: the summary and the menu header draw the Courage animal (streamed), never the real name's initials
  const ss = noComments(S.studentShell);
  if (/initials\(account\.name\)/.test(ss) || (ss.match(/<ShellAvatar profile=\{profile\}/g) || []).length !== 3 || !/<CourageAvatar choice=\{p\.avatarChoice\} username=\{p\.username\}/.test(ss)) p.push('one avatar: the student\'s Courage animal in the bar and the menu header');
  if (!/profile=\{user \? loadShellProfile\(user\.id\) : Promise\.resolve\(null\)\}/.test(shell)) p.push('AppShell: the avatar comes from the own row (loadShellProfile), streamed');
  return p;
}
function of02(S = SRC, files = { slotPages: listSlotPages(), deletePages: ['app/(site)/settings/account/delete/page.tsx', 'app/(site)/settings/account/delete/confirm/page.tsx'].every(exists) }) {
  const p = [];
  const want = ['app/(site)/@modal/(.)settings/[section]/page.tsx', 'app/(site)/@modal/(.)settings/page.tsx'];
  if (JSON.stringify(files.slotPages) !== JSON.stringify(want)) p.push(`popup pages ${files.slotPages} ≠ exactly /settings + /settings/<one section> (a catch-all intercept could capture the delete screens)`);
  if (!/export default function \w+\(\) \{\s*return null;\s*\}/.test(noComments(S.slotDefault))) p.push('@modal/default.tsx: the slot is empty on every other page');
  if (!/variant="page"|renderSettings\(section, "page"\)/.test(S.page) || !/renderSettings\(\[\], "modal"\)/.test(S.popup) || !/renderSettings\(\[section\], "modal"\)/.test(S.popupSection)) p.push('page = the full window, popup routes = the modal window');
  const w = noComments(S.window);
  if (!/const here = isSettingsPath\(pathname\);/.test(w) || !/\{here \? win : null\}/.test(w) || !/if \(!here && d\.open\) d\.close\(\);/.test(w)) p.push('the popup must hide itself as soon as the URL leaves Settings');
  if (!files.deletePages) p.push('the PRIVACY-1 delete pages must keep their own static pages');
  return p;
}
function listSlotPages() {
  const out = [];
  const root = 'app/(site)/@modal';
  if (!exists(root)) return out;
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (e.name === 'page.tsx') out.push(`${d}/page.tsx`);
    }
  })(root);
  return out.sort();
}
function of03(M = SEC) {
  const p = [];
  const show = (seg) => { const r = M.parseSection(seg); return r.kind === 'window' ? `w:${r.category ?? '-'}:${r.popup ?? '-'}` : r.kind === 'redirect' ? `r:${r.to}` : 'x'; };
  const want = {
    '': 'w:-:-', account: 'w:account:-', preparation: 'w:preparation:-', privacy: 'w:privacy:-', billing: 'w:billing:-', notifications: 'w:notifications:-', help: 'w:help:-',
    exams: 'w:preparation:addExam', 'study-plan': 'w:preparation:studyTime', username: 'w:account:courageId', about: 'w:privacy:personal', profile: 'w:privacy:-',
    avatar: 'r:/profile?edit=1', nope: 'x', 'account/delete': 'x', 'account/delete/confirm': 'x', 'ACCOUNT': 'x',
  };
  for (const [k, v] of Object.entries(want)) { const got = show(k ? k.split('/') : []); if (got !== v) p.push(`/settings/${k} → ${got}, want ${v}`); }
  const paths = { '/settings': true, '/settings/account': true, '/settings/exams': true, '/settings/account/delete': false, '/settings/account/delete/confirm': false, '/settings/avatar': false, '/profile': false, '/dashboard': false, '/settingsx': false };
  for (const [x, v] of Object.entries(paths)) if (M.isSettingsPath(x) !== v) p.push(`isSettingsPath(${x}) ≠ ${v}`);
  if (M.categoryFromPath('/settings/exams') !== 'preparation' || M.categoryFromPath('/settings') !== null) p.push('categoryFromPath');
  return p;
}
function of04(S = SRC) {
  const p = [];
  const w = noComments(S.window);
  if (!/onCancel=\{\(e\) => \{\s*e\.preventDefault\(\);\s*close\(\);/.test(w) || !/if \(e\.target === dialog\.current\) close\(\);/.test(w)) p.push('window: Esc / outside tap must close it');
  if (!/aria-label=\{W\.close\}/.test(w) || !/close: "Close settings"/.test(S.copy)) p.push('window: the cross is labelled "Close settings"');
  if (!/if \(e\.key !== "Escape" \|\| e\.defaultPrevented \|\| document\.querySelector\("dialog\[open\]"\)\) return;/.test(w)) p.push('page Esc must yield to an open popup');
  if (!/window\.history\.pushState\(null, "", href\)/.test(w) || !/window\.history\.replaceState\(null, "", href\)/.test(w) || !/const desktop = window\.matchMedia\(DESKTOP\)\.matches;/.test(w) || !/!desktop && c !== null\) \{\s*pushed\.current \+= 1;\s*window\.history\.pushState/.test(w)) p.push('desktop replaces, phones push (Back = the list)');
  if (!/variant === "modal" \? "h-dvh w-full lg:/.test(w)) p.push('the popup is full screen on phones');
  const pu = noComments(S.popupUi);
  if (!/max-sm:mb-0 max-sm:max-h-\[92dvh\] max-sm:w-full/.test(pu) || !/max-sm:rounded-b-none/.test(pu)) p.push('popups: a bottom sheet on phones');
  if (!/onCancel=\{\(e\) => \{\s*e\.preventDefault\(\);\s*onClose\(\);/.test(pu) || !/aria-label="Close"/.test(pu)) p.push('popups: Esc + a labelled cross close them');
  return p;
}
/** string literals + JSX text of a source (what a student can read) */
function visibleText(src) {
  const code = noComments(src).replace(/import [^;]+;/g, '').replace(/\$\{[^}]*\}/g, ' ');
  const lits = [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2]);
  const jsx = [...code.matchAll(/>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g)].map((m) => m[1]);
  return [...lits, ...jsx].filter((t) => /[A-Za-z]{3}/.test(t) && !/^[\w./@:#?=&-]+$/.test(t) || / /.test(t));
}
function of05(S = SRC) {
  const p = [];
  const files = [['content/settings.ts', S.copy], ...settingsFiles(), [F.studentShell, S.studentShell], [F.profilePage, S.profilePage]];
  for (const [f, src] of files) {
    const bad = visibleText(src).filter((t) => /(?<![-_])\busername\b(?![-_])|\buser name\b/i.test(t) && !/^[\w.[\]]+$/.test(t) && !/data-|className|aria-describedby|autoComplete/.test(t));
    if (bad.length) p.push(`${f}: "username" in student text: ${bad.slice(0, 3).join(' | ')}`);
  }
  const copy = JSON.stringify(USER.USERNAME_COPY);
  if (/username/i.test(copy)) p.push('USERNAME_COPY still says "username"');
  if (!/label: "Courage ID"/.test(S.copy) || !/courageId: "Courage ID"/.test(S.copy)) p.push('"Courage ID" is the label');
  return p;
}
function of06(S = SRC) {
  const p = [];
  const ss = noComments(S.studentShell);
  if (/data-lang-choice|languageNote|cl-ss__lang|Languages\b/.test(ss)) p.push('a language control in the avatar menu (owner: removed)');
  if (!/<Link className="cl-ss__who cl-ss__who--link" href="\/profile" data-account-item="who">/.test(ss) || !/<span className="cl-ss__cid">@\{p\.username\}<\/span>/.test(ss)) p.push('menu header: avatar + name + @Courage ID, linking to Profile');
  // UI-1 TODAY avatar drawer (owner 1 Jan 2027): Profile is the name row (above) — no separate Profile item / icon
  if (/case "profile":/.test(ss) || !/case "settings":\s*return <Icon icon=\{Settings\}/.test(ss) || !/case "help":\s*return <Icon icon=\{CircleHelp\}/.test(ss) || !/const icon = <MenuIcon k=\{l\.key\} \/>;/.test(ss)) p.push('menu items Settings / Help with icons (Profile = the name row)');
  if (!/<form action=\{logoutAction\} className="cl-ss__outf">\s*<button type="submit" className="cl-ss__out" data-sign-out="">/.test(ss)) p.push('Sign out: the existing flow, unchanged');
  return p;
}
function of07(M = SURVEY, S = SRC) {
  const p = [];
  const codes = M.SURVEY.map((q) => `${q.id}:${q.choices.map((c) => c.code).join(',')}`);
  const want = ['reason:finished_exam,elsewhere,few_questions,bugs,privacy,other', 'used_for:lt_week,weeks,months,gt_6_months', 'stay:more_mocks,more_questions,hindi,explanations,nothing', 'come_back:yes,maybe,no'];
  if (JSON.stringify(codes) !== JSON.stringify(want)) p.push(`survey codes ${codes}`);
  if (M.CONFIRM_STEP !== 4) p.push('confirm = step 5 of 5');
  if (M.canNext(0, []) || !M.canNext(0, ['bugs']) || M.canNext(0, ['nonsense']) || M.canNext(1, ['bugs', 'bugs']) || !M.canNext(3, [null, null, null, 'maybe']) || M.canNext(4, ['bugs', 'weeks', 'hindi', 'yes'])) p.push('Next needs a real answer for its own question');
  for (let step = 0; step < 4; step++) if (M.canRequestDeletion(step, true)) p.push(`the request can be sent from step ${step + 1}`);
  if (M.canRequestDeletion(4, false) || !M.canRequestDeletion(4, true)) p.push('the request needs the tick on "Are you sure?"');
  if (M.nextStep(3) !== 4 || M.nextStep(4) !== 4 || M.previousStep(0) !== 0 || M.previousStep(4) !== 3) p.push('step bounds');
  const d = noComments(S.deleteFlow);
  if (!/disabled=\{!canRequestDeletion\(s\.step, ticked\)\}/.test(d) || !/data-delete-skip/.test(d) || !/disabled=\{!canNext\(s\.step, s\.answers\)\}/.test(d)) p.push('the buttons follow the rules (Next / Skip / the tick)');
  // Part B (migration 188): switch OFF (the e-mail request) never stores or sends the answers; switch ON keeps ONLY the
  // checked codes (surveyPayload) in sessionStorage for the confirm screen — never fetch / an action / the database here
  const off = d.slice(d.indexOf('export function DeleteRequestFlow'), d.indexOf('export function DeleteSurveyLink'));
  const on = d.slice(d.indexOf('export function DeleteSurveyLink'), d.indexOf('function useSurveySteps'));
  if (!off || !on || /Storage|fetch\(|Action\(|supabase/.test(off)) p.push('switch OFF: the survey answers must not be stored or sent');
  if (/fetch\(|Action\(|supabase|localStorage/.test(d) || (d.match(/sessionStorage\.setItem\(/g) || []).length !== 1 || !/const p = surveyPayload\(s\.answers\);\s*if \(p\) window\.sessionStorage\.setItem\(SURVEY_STORAGE_KEY, JSON\.stringify\(p\)\)/.test(on)) p.push('switch ON: only the checked codes (surveyPayload) go to sessionStorage, nothing is sent from here');
  const z = noComments(S.danger);
  if (!/isAccountDeletionEnabled\(\) \? \(\s*<PrivacySettingsSection \/>/.test(z) || !/<DeleteRequestFlow requestHref=\{DELETE_ACCOUNT_MAILTO\}>Delete my account<\/DeleteRequestFlow>/.test(z) || !z.includes('"mailto:support@couragelibrary.in?subject=Account%20deletion%20request"')) p.push('the final step keeps today\'s behaviour (e-mail request while off; PRIVACY-1 when on)');
  return p;
}
function of08(S = SRC, M = SP) {
  const p = [];
  const prep = noComments(S.prep);
  if (!/const only = picks\.length < 2;/.test(prep) || !/disabled=\{pending \|\| only\}/.test(prep) || !/!only && save\(/.test(prep)) p.push('the only exam cannot be removed');
  if (!/picks\.length < MAX_EXAMS \?/.test(prep) || SCHEMA.MAX_EXAMS !== 3) p.push('add up to 3 exams');
  if (JSON.stringify([...M.STUDY_MINUTES]) !== '[30,60,90,120]') p.push('study-time presets ≠ 30 / 60 / 90 / 120 (the quick options)');
  if (M.OWN_TIME_MIN !== 10 || M.OWN_TIME_MAX !== 600 || M.OWN_TIME_STEP !== 5) p.push('own time bounds 10–600 min in 5s');
  const own = [[10, true], [600, true], [45, true], [5, false], [605, false], [12, false], [0, false], [NaN, false], ['60', false]];
  for (const [v, ok] of own) if (M.isOwnTime(v) !== ok) p.push(`isOwnTime(${v}) ≠ ${ok}`);
  // Part B (migration 187): the own time is live — the − / + stepper (stepOwnTime) inside 10–600, 5-minute steps
  if (!/data-own-time="live"/.test(prep) || !/setPicked\(stepOwnTime\(shown, -1\)\)/.test(prep) || !/setPicked\(stepOwnTime\(shown, 1\)\)/.test(prep) || /saveStudyPlanAction\(\{ minutes: (?!picked|null)/.test(prep)) p.push('own time: the − / + stepper saves the picked value');
  const st = [[45, 1, 50], [45, -1, 40], [10, -1, 10], [600, 1, 600], [12, 1, 10], [13, -1, 15], [595, 1, 600]];
  for (const [m, dir, want] of st) if (typeof M.stepOwnTime !== 'function' || M.stepOwnTime(m, dir) !== want) p.push(`stepOwnTime(${m}, ${dir}) ≠ ${want}`);
  if (/type="date"/.test(prep + noComments(S.privacy))) p.push('a native date picker');
  if (!/<ExamLogoBadge logo=\{e\.logo\}/.test(prep)) p.push('exam logos (EXAM-LOGO-1)');
  return p;
}
function of09(S = SRC) {
  const p = [];
  const files = [[F.window, S.window], [F.popupUi, S.popupUi], [F.prep, S.prep], [F.editProfile, S.editProfile], [F.account, S.account]];
  for (const [f, src] of files) {
    for (const m of noComments(src).matchAll(/<button\b([^>]*)>\s*(<(?:Icon|[A-Z]\w*) [^>]*\/>)\s*<\/button>/g)) if (!/aria-label=/.test(m[1])) p.push(`${f}: an icon-only button without aria-label`);
  }
  if (!/aria-label=\{C\.title\}/.test(S.editProfile) || !/title: "Edit profile"/.test(S.copy)) p.push('the pencil is labelled "Edit profile"');
  if (!/aria-label=\{C\.optionsLabel\(e\.title\)\}/.test(S.prep)) p.push('the exam ⋯ button is labelled');
  return p;
}
function of10(M = NAV, S = SRC) {
  const p = [];
  const cases = [['  Jan   Kumar ', 'Jan Kumar'], ['Prakash', 'Prakash'], ["D'Souza-Rao", "D'Souza-Rao"], ['राम कुमार', 'राम कुमार'], ['x'.repeat(40), 'x'.repeat(40)], ['x'.repeat(41), null], ['', null], ['   ', null], ['Jan123', null], ['http://x.y', null], ['😀', null], ['-Jan', null], [42, null], [null, null]];
  for (const [i, o] of cases) if (M.cleanDisplayName(i) !== o) p.push(`cleanDisplayName(${JSON.stringify(i)}) = ${JSON.stringify(M.cleanDisplayName(i))}`);
  if (!/displayNameHint: "Not shown to other students\."/.test(S.copy)) p.push('the hint "Not shown to other students."');
  if (!/maxLength=\{DISPLAY_NAME_MAX\}/.test(S.editProfile)) p.push('the input is capped at 40');
  if (!/\.select\("username, created_at"\)/.test(S.publicProfile)) p.push('the public profile shows more than Courage ID + month joined');
  if (/displayName|full_name/.test(noComments(read('app/(site)/u/[username]/page.tsx')))) p.push('the display name on the public profile');
  return p;
}
function of11(S = SRC) {
  const p = [];
  if (!/<form\s+noValidate/.test(S.editProfile) || !/FIELD_ERROR_CLASS/.test(S.editProfile) || !/<FieldError id="display-name-error">/.test(S.editProfile)) p.push('Edit profile: noValidate + the field error style');
  if (!/FIELD_ERROR_CLASS/.test(S.prep) || !/<FieldError id=\{`date-err-\$\{e\.slug\}`\}>/.test(S.prep)) p.push('Exam dates: the field error style');
  for (const k of ['prep', 'privacy', 'editProfile']) if (/text-red-|text-danger-\d|role="alert"/.test(noComments(S[k]))) p.push(`${F[k]}: its own error style (use FormError / FieldError)`);
  return p;
}
const FROZEN = ['lib/auth/signed-in-routes.ts', 'lib/supabase/middleware.ts', 'middleware.ts', 'supabase/migrations', 'wrangler.jsonc', 'components/privacy', 'app/(site)/settings/account/delete', 'app/(site)/auth', 'lib/profile/server.ts', 'app/(site)/u', 'lib/payments', 'app/(site)/billing', 'app/api'];
function of12(changed = (git(['diff', '--name-only', BASE, '--', ...FROZEN]) ?? 'GIT-FAILED') + (git(['ls-files', '--others', '--exclude-standard', '--', ...FROZEN]) ?? '')) {
  const p = [];
  if (/GIT-FAILED/.test(changed)) return ['cannot diff against the fixed base'];
  const files = changed.split('\n').map((x) => x.trim()).filter(Boolean);
  if (files.length) p.push(`NOT TO CHANGE touched: ${files.join(', ')}`);
  return p;
}
function of13(ci = SRC.ci, pin = SRC.pin) {
  const p = [];
  if (!/q ONBOARD-FIX-1 node scripts\/test_onboard_fix1\.cjs \|\| fail=1/.test(ci) || !/q ONBOARD-FIX-1-SELFTEST node scripts\/test_onboard_fix1\.cjs --self-test \|\| fail=1/.test(ci)) p.push('not in the CI offline list');
  if (!/"ONBOARD-FIX-1"/.test(pin) || !/"ONBOARD-FIX-1-SELFTEST"/.test(pin)) p.push('not in the CI-SPEED-1 pin');
  return p;
}

const CHECKS = [
  ['OF-01 one shell on /settings/* and /profile (direct load and client navigation): no own frame, no own header / footer / main; one avatar', () => of01()],
  ['OF-02 routes: one page + popup for /settings and one section only; empty slot; popup hides off Settings; delete pages untouched', () => of02()],
  ['OF-03 URL table: categories, old sub-pages deep-link to category + popup, avatar → Profile, unknown → 404', () => of03()],
  ['OF-04 window: Esc / cross / outside close; desktop replace, phone push; phone full screen; bottom-sheet popups', () => of04()],
  ['OF-05 copy: Courage ID, no "username" in student text', () => of05()],
  ['OF-06 avatar menu: header → Profile, icons, Sign out unchanged, no language control', () => of06()],
  ['OF-07 delete flow: 4 questions, no early submit, tick required, today\'s final behaviour', () => of07()],
  ['OF-08 preparation: only-exam guard, ≤ 3 exams, study-time bounds, no native date picker, logos', () => of08()],
  ['OF-09 a11y: icon-only buttons labelled', () => of09()],
  ['OF-10 display name: cleaned on the server, private hint, public profile unchanged', () => of10()],
  ['OF-11 form errors: FORM-VALIDATION style, noValidate', () => of11()],
  [`OF-12 NOT TO CHANGE vs ${BASE}: signed-in list, middleware, migrations, switches, PRIVACY-1, auth, public profile, payments`, () => of12()],
  ['OF-13 wiring: CI offline list + CI-SPEED-1 pin', () => of13()],
];

const brk = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`negative control anchor missing: ${a.slice(0, 60)}`);
  return s.split(a).join(b);
};
const withM = (M, key, fn) => ({ ...M, [key]: fn });
const NCS = [
  ['N-1 AppShell picks a frame from the path → OF-01', () => of01({ ...SRC, shell: SRC.shell + '\nif (account && isSettingsFocus(pathname)) {}' })],
  ['N-2 a nested /settings layout → OF-01', () => of01(SRC, { settingsLayout: true, profileLayout: false, chrome: false })],
  ['N-3 the window draws its own <main> → OF-01', () => of01({ ...SRC, window: SRC.window + '\nconst x = <main />;' })],
  ['N-4 the avatar back to the real name\'s initials → OF-01', () => of01({ ...SRC, studentShell: SRC.studentShell + '\nconst a = initials(account.name);' })],
  ['N-5 a catch-all popup route → OF-02', () => of02(SRC, { slotPages: [...listSlotPages(), 'app/(site)/@modal/(.)settings/[...rest]/page.tsx'].sort(), deletePages: true })],
  ['N-6 the popup stays over other pages → OF-02', () => of02({ ...SRC, window: brk(SRC.window, '{here ? win : null}', '{win}') })],
  ['N-7 /settings/account/delete opens the window → OF-03', () => of03(withM(SEC, 'parseSection', (seg) => (seg && seg[1] === 'delete' ? { kind: 'window', category: 'account', popup: null } : SEC.parseSection(seg))))],
  ['N-8 /settings/exams without its popup → OF-03', () => of03(withM(SEC, 'parseSection', (seg) => (seg && seg[0] === 'exams' ? { kind: 'window', category: 'preparation', popup: null } : SEC.parseSection(seg))))],
  ['N-9 Esc on the page ignores an open popup → OF-04', () => of04({ ...SRC, window: brk(SRC.window, ' || document.querySelector("dialog[open]")', '') })],
  ['N-10 phones replace instead of push → OF-04', () => of04({ ...SRC, window: brk(SRC.window, 'window.history.pushState(null, "", href)', 'window.history.replaceState(null, "", href)') })],
  ['N-11 a popup without its cross label → OF-04', () => of04({ ...SRC, popupUi: brk(SRC.popupUi, 'aria-label="Close"', '') })],
  ['N-12 "username" back in the copy → OF-05', () => of05({ ...SRC, copy: brk(SRC.copy, 'label: "Courage ID"', 'label: "Username"') })],
  ['N-13 the language switch back in the menu → OF-06', () => of06({ ...SRC, studentShell: SRC.studentShell + '\nconst l = <button data-lang-choice="en" />;' })],
  ['N-14 the menu header no longer links to Profile → OF-06', () => of06({ ...SRC, studentShell: brk(SRC.studentShell, 'href="/profile" data-account-item="who"', 'href="/settings" data-account-item="who"') })],
  ['N-15 the request sendable without the tick → OF-07', () => of07(withM(SURVEY, 'canRequestDeletion', (step) => step === 4), SRC)],
  ['N-16 Next without an answer → OF-07', () => of07(withM(SURVEY, 'canNext', () => true), SRC)],
  ['N-17 the survey answers sent somewhere → OF-07', () => of07(SURVEY, { ...SRC, deleteFlow: SRC.deleteFlow + '\nfetch("/x");' })],
  ['N-18 the final button without its rule → OF-07', () => of07(SURVEY, { ...SRC, deleteFlow: brk(SRC.deleteFlow, 'disabled={!canRequestDeletion(s.step, ticked)}', 'disabled={false}') })],
  ['N-18b switch OFF stores the answers → OF-07', () => of07(SURVEY, { ...SRC, deleteFlow: brk(SRC.deleteFlow, '  const [ticked, setTicked] = useState(false);', '  const [ticked, setTicked] = useState(false);\n  window.sessionStorage.setItem("x", "y");') })],
  ['N-18c switch ON stores the raw answers → OF-07', () => of07(SURVEY, { ...SRC, deleteFlow: brk(SRC.deleteFlow, 'const p = surveyPayload(s.answers);', 'const p = s.answers;') })],
  ['N-19 the only exam removable → OF-08', () => of08({ ...SRC, prep: brk(SRC.prep, 'const only = picks.length < 2;', 'const only = false;') })],
  ['N-20 own time 1 minute allowed → OF-08', () => of08(SRC, { ...SP, OWN_TIME_MIN: 1, isOwnTime: (v) => Number.isInteger(v) && v >= 1 && v <= 600 })],
  ['N-20b the stepper leaves 10–600 → OF-08', () => of08(SRC, { ...SP, stepOwnTime: (m, dir) => m + dir * 5 })],
  ['N-21 a native date picker → OF-08', () => of08({ ...SRC, prep: SRC.prep + '\nconst d = <input type="date" />;' })],
  ['N-22 the pencil without its label → OF-09', () => of09({ ...SRC, editProfile: brk(SRC.editProfile, 'aria-label={C.title}', '') })],
  ['N-23 an unlabelled icon button → OF-09', () => of09({ ...SRC, prep: SRC.prep + '\nconst b = <button type="button">\n  <Icon icon={Plus} size={18} />\n</button>;' })],
  ['N-24 a display name with digits accepted → OF-10', () => of10({ ...NAV, cleanDisplayName: (v) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : null) }, SRC)],
  ['N-25 the private hint gone → OF-10', () => of10(NAV, { ...SRC, copy: brk(SRC.copy, 'displayNameHint: "Not shown to other students."', 'displayNameHint: "Shown on your profile."') })],
  ['N-26 Edit profile without noValidate → OF-11', () => of11({ ...SRC, editProfile: brk(SRC.editProfile, '<form\n      noValidate', '<form\n     ') })],
  ['N-27 the signed-in list changed → OF-12', () => of12('lib/auth/signed-in-routes.ts\n')],
  ['N-28 a migration added → OF-12', () => of12('supabase/migrations/20261226000186_x.sql\n')],
  ['N-29 not in the CI list → OF-13', () => of13(SRC.ci.replace('q ONBOARD-FIX-1 node', 'q ONBOARD-FIX-X node'))],
];

let failed = 0;
if (!SELF) {
  const RUN = CHECKS.filter(([name]) => LANE || !name.startsWith('OF-12 '));
  if (!LANE) console.log('  INFO  OF-12 is lane-only (run with --lane before a release push): CI has no base commit');
  for (const [name, fn] of RUN) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    if (p.length) failed++;
    console.log(`  ${p.length ? 'FAIL' : 'PASS'}  ${name}${p.length ? '\n        ' + p.join('; ').slice(0, 1500) : ''}`);
  }
  console.log(`\nONBOARD-FIX-1: ${RUN.length - failed}/${RUN.length} passed`);
} else {
  for (const [name, fn] of NCS) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    const fires = p.length > 0 && !p.every((x) => /negative control anchor missing|threw:/.test(x));
    if (!fires) failed++;
    console.log(`  ${fires ? 'PASS' : 'FAIL'}  ${name}${fires ? '' : ' — the check did NOT fail: ' + p.join('; ')}`);
  }
  console.log(`\nONBOARD-FIX-1-SELFTEST: ${NCS.length - failed}/${NCS.length} negative controls fire`);
}
process.exit(failed ? 1 : 0);
