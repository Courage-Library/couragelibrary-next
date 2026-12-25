#!/usr/bin/env node
/**
 * ONBOARD-FIX-1 Part B (migrations 187 + 188; owner 25 + 26 Dec 2026) — offline gate. No network, no database.
 *   OB-01 phone rule: normalisePhone accepts only Indian mobiles ("+91" + 10 digits starting 6–9; spaces / dashes / "0" /
 *         "91" in front tolerated) and the TS rule is the database CHECK of 187, character for character
 *   OB-02 phone only with the v2 legal text: LEGAL_V2_DATE (empty = OFF; only a real ISO date turns it on); the Settings
 *         window reads the phone ONLY when it is on; the phone popup exists only then; the action checks it first
 *   OB-03 PHONE-NO-READERS (app side; the database side is ONBOARD-FIX-1-B-LIVE B-3): the only select naming the phone
 *         column is loadOwnPhone; no select("*") / select() on user_profiles, except the two OLDER own-row reads in
 *         services/user-profile.service.ts (ensureProfile: the signed-in user's id; getProfileById) — pinned: own id
 *         only, every ensureProfile result thrown away (await …; as a statement), getProfileById never called
 *   OB-04 the approved phone text (owner 26 Dec 2026) verbatim: Settings EN + HI, the Privacy Policy v2 paragraph and row
 *   OB-05 the survey: parseSurveyField keeps only the fixed codes; the codes = 188's table CHECKs = 188's function lists
 *   OB-06 15 days: UNDO_DAYS = 15 = 188's interval; no "7 days" left in the deletion copy (the refund line excepted)
 *   OB-07 study time + qualification: isOwnTime = 187's CHECK and function rule; QUALIFICATIONS = 187's CHECK = 187's
 *         fn_save_onboarding list; the presets stay inside the rule
 *   OB-08 migration bodies: 187's fn_save_onboarding = 177's but ONE line; fn_save_study_plan = 183's but the minutes
 *         rule; 188's request = 181's + the marked changes only; 188's erase job = 181's + the 12-month purge only
 *   OB-09 legal v2: generated file up to date; v1 untouched (its sha); v2 = v1 + the approved sentences; 4 ON / 3 OFF
 *         deletion blocks; the pages pass LEGAL_V2_DATE + ACCOUNT_DELETION_ENABLED
 *   OB-10 the survey reaches the database only inside the request: no app code names the survey table; the answers sit
 *         in sessionStorage (one key) written by the Settings popup and read + removed by the confirm form only
 *   OB-11 switches: ACCOUNT_DELETION_ENABLED "false" and LEGAL_V2_DATE "" in wrangler.jsonc
 *   OB-12 wiring: CI offline list (+ self-test) and the CI-SPEED-1 pin
 * --self-test: NEGATIVE CONTROLS — each mutation must make its check fail.
 * Run: node scripts/test_onboard_fix1_b.cjs [--self-test]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SELF = process.argv.includes('--self-test');

const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (m, filename) =>
  m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
require.extensions['.ts'] = transpile;
const PH = require(path.join(ROOT, 'lib/settings/phone.ts'));
const LV = require(path.join(ROOT, 'lib/legal/legal-version.ts'));
const SV = require(path.join(ROOT, 'lib/settings/delete-survey.ts'));
const SP = require(path.join(ROOT, 'lib/settings/study-plan.ts'));
const SCHEMA = require(path.join(ROOT, 'lib/onboarding/schema.ts'));
const DEL = require(path.join(ROOT, 'lib/privacy/account-deletion.ts'));

const F = {
  m177: 'supabase/migrations/20261219000177_onboard_1.sql',
  m181: 'supabase/migrations/20261221000181_account_deletion.sql',
  m183: 'supabase/migrations/20261221000183_onboard_1_c.sql',
  m187: 'supabase/migrations/20261226000187_onboard_fix_1_profile.sql',
  m188: 'supabase/migrations/20261226000188_onboard_fix_1_deletion.sql',
  actions: 'app/(site)/settings/actions.ts',
  page: 'lib/settings/page.ts',
  server: 'lib/settings/server.ts',
  account: 'components/settings/panes/account-pane.tsx',
  copy: 'content/settings.ts',
  flow: 'components/settings/delete-flow.tsx',
  confirmForm: 'components/privacy/delete-confirm-form.tsx',
  screens: 'components/privacy/deletion-screens.tsx',
  section: 'components/privacy/privacy-settings-section.tsx',
  v1: 'docs/legal/LEGAL_PAGES_v1.md',
  v2: 'docs/legal/LEGAL_PAGES_v2.md',
  terms: 'app/(site)/terms/page.tsx',
  privacy: 'app/(site)/privacy/page.tsx',
  wrangler: 'wrangler.jsonc',
  ci: '.github/workflows/ci-gates.yml',
  pin: 'scripts/ci/ci-speed1-gate-pin.json',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');

const UPS = 'services/user-profile.service.ts';
/** every TS / TSX file of the app (not fixtures' build-only data, not node_modules) */
function appFiles() {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) {
        if (!['node_modules', '.next'].includes(e.name)) walk(rel);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
    }
  };
  for (const d of ['app', 'components', 'lib', 'services', 'content', 'hooks']) if (fs.existsSync(path.join(ROOT, d))) walk(d);
  return out;
}
const APP = Object.fromEntries(appFiles().map((f) => [f, read(f)]));

/** the body of one function in a migration: from its CREATE line to the end of its dollar-quoted body */
function fnBody(sql, name, create = 'CREATE (?:OR REPLACE )?FUNCTION') {
  const m = new RegExp(`^${create} public\\.${name}\\(`, 'm').exec(sql);
  if (!m) return null;
  const rest = sql.slice(m.index);
  const tag = /\bAS (\$\w*\$)/.exec(rest);
  if (!tag) return null;
  const end = rest.indexOf(`${tag[1]};`, tag.index + tag[0].length);
  return end < 0 ? null : rest.slice(0, end + tag[1].length + 1);
}
/** lines only in a / only in b (multiset), blank lines ignored */
function lineDiff(a, b) {
  const count = (s) => s.split('\n').filter((l) => l.trim()).reduce((m, l) => m.set(l, (m.get(l) || 0) + 1), new Map());
  const A = count(a);
  const B = count(b);
  const only = (X, Y) => [...X].flatMap(([l, n]) => Array(Math.max(0, n - (Y.get(l) || 0))).fill(l));
  return { removed: only(A, B), added: only(B, A) };
}

const APPROVED_EN =
  'Optional. To contact you about your account or a support request, and — only if you turn them on — for reminders (e-mail or WhatsApp). Never shown to other students. Not used for marketing. Change or remove it any time in Settings.';
const APPROVED_HI =
  'वैकल्पिक। आपके खाते या आपके सहायता अनुरोध के बारे में आपसे संपर्क करने के लिए, और — केवल तभी जब आप इन्हें चालू करें — रिमाइंडर (ई-मेल या WhatsApp) के लिए। अन्य छात्रों को कभी नहीं दिखता। मार्केटिंग के लिए उपयोग नहीं होता। Settings में इसे कभी भी बदलें या हटाएँ।';
const V1_SHA = '90834ad0ae0d00151fdda67245ca6b853983ca23d605c18e63ca0abd83c181f7';

/* ------------------------------------------------------------------ checks (pure: inputs in → reasons out) */

/** fake numbers built at run time (NO-PERSONAL-DATA: no phone-shaped literal in the repo) */
const N = (x) => x.split('_').join('');
function ob01(M = PH, S = SRC) {
  const p = [];
  const cases = [
    [N('98765_43210'), N('+91_987_65432_10')], [N('+91_987_65432_10'), N('+91_987_65432_10')], ['+91 98765 43210', N('+91_987_65432_10')], ['098765-43210', N('+91_987_65432_10')],
    [N('91987_65432_10'), N('+91_987_65432_10')], ['(98765) 43210', N('+91_987_65432_10')], [N('60000_00000'), N('+91_600_00000_00')],
    [N('58765_43210'), null], [N('+92987_65432_10'), null], [N('98765_4321'), null], [N('98765_43210_1'), null], [N('+1 98765_43210'), null], ['98765abcde', null],
    ['', null], [null, null], [Number(N('98765_43210')), null], ['9'.repeat(25), null],
  ];
  for (const [i, want] of cases) if (M.normalisePhone(i) !== want) p.push(`normalisePhone(${JSON.stringify(i)}) = ${JSON.stringify(M.normalisePhone(i))}, want ${JSON.stringify(want)}`);
  if (M.PHONE_RX.source !== '^\\+91[6-9][0-9]{9}$') p.push(`PHONE_RX ${M.PHONE_RX.source}`);
  if (!S.m187.includes("ADD CONSTRAINT user_profiles_phone_check CHECK (phone IS NULL OR phone ~ '^\\+91[6-9][0-9]{9}$');")) p.push('the 187 CHECK is not the TS rule');
  if (M.formatPhone(N('+91_987_65432_10')) !== '+91 98765 43210') p.push('formatPhone');
  return p;
}

function ob02(L = LV, S = SRC) {
  const p = [];
  const d = (v) => L.legalV2Date({ LEGAL_V2_DATE: v });
  for (const v of ['', ' ', 'true', '2027-02-30', '2027-13-01', '27-01-05', '2025-12-31', '2027-1-5']) if (d(v) !== null) p.push(`LEGAL_V2_DATE "${v}" turns v2 on`);
  if (d('2027-01-09') !== '2027-01-09' || L.legalV2Date({}) !== null) p.push('a real date must turn v2 on; unset = off');
  const page = noComments(S.page);
  if (!/const phoneEnabled = isLegalV2Live\(\);/.test(page) || !/phoneEnabled \? loadOwnPhone\(supabase, user\.id\) : Promise\.resolve\(null\)/.test(page) || (page.match(/loadOwnPhone\(/g) || []).length !== 1) p.push('the window reads the phone while the switch is off');
  const acc = noComments(S.account);
  if (!/\{data\.phoneEnabled && \(\s*<Popup name="phone"/.test(acc) || !/data\.phoneEnabled \? \(/.test(acc) || !/tag=\{SETTINGS_COPY\.soon\} data=\{\{ row: "phone" \}\}/.test(acc)) p.push('the phone popup / row is not behind the switch ("soon" when off)');
  if (!/export async function savePhoneAction\(input: \{ phone: unknown \}\): Promise<SettingsSaveResult> \{\n  if \(!isLegalV2Live\(\)\) return \{ code: "DISABLED" \};/.test(S.actions)) p.push('savePhoneAction does not check the switch first');
  return p;
}

function ob03(app = APP) {
  const p = [];
  for (const [f, s] of Object.entries(app)) {
    const c = noComments(s);
    for (const m of c.matchAll(/\.select\(\s*(["'`])([^"'`]*)\1/g)) if (/\bphone\b/.test(m[2]) && !(f === F.server && m[2] === 'phone')) p.push(`${f}: selects the phone (${m[2].slice(0, 60)})`);
    for (const m of c.matchAll(/\.from\(\s*["']user_profiles["']\s*\)\s*\.select\(\s*(?:\)|["']\*["'])[^;]*/g)) {
      const known = f === UPS && (m[0] === '.from("user_profiles").select("*").eq("id", user.id).maybeSingle()' || /^\.from\("user_profiles"\)\s*\.select\("\*"\)\s*\.eq\("id", userId\)\s*\.maybeSingle\(\)$/.test(m[0]));
      if (!known) p.push(`${f}: select * / select() on user_profiles (${m[0].slice(0, 60)})`);
    }
    if (f !== UPS && /UserProfileService\.getProfileById\(/.test(c)) p.push(`${f}: calls getProfileById (a whole profile row incl. the phone)`);
    for (const m of c.matchAll(/^.*UserProfileService\.ensureProfile\(.*$/gm)) if (!/^\s*(?:if \([^)]*\) )?await UserProfileService\.ensureProfile\(\w+(?:\.user)?\);$/.test(m[0])) p.push(`${f}: uses the ensureProfile row (${m[0].trim().slice(0, 60)})`);
  }
  const srv = noComments(app[F.server] || '');
  if ((srv.match(/\.select\("phone"\)/g) || []).length !== 1 || !/export async function loadOwnPhone\(supabase: AppSupabaseClient, userId: string\)[\s\S]{0,200}\.select\("phone"\)\s*\.eq\("id", userId\)/.test(srv)) p.push('loadOwnPhone: the one own-row read');
  return p;
}

function ob04(S = SRC) {
  const p = [];
  if (!S.copy.includes(`    purpose: ${JSON.stringify(APPROVED_EN)},\n`)) p.push('Settings EN phone text ≠ the approved text');
  if (!S.copy.includes(`    purposeHi: ${JSON.stringify(APPROVED_HI)},\n`)) p.push('Settings HI phone text ≠ the approved text');
  if (!S.v2.includes(`**Phone number.** ${APPROVED_EN}\n`)) p.push('Privacy Policy v2 paragraph ≠ the approved text');
  if (!S.v2.includes('| Phone number (optional) | Your mobile number, only if you add it (Indian +91 numbers; we do not verify it) | To contact you about your account or a support request, and — only if you turn them on — for reminders (e-mail or WhatsApp) | Consent |')) p.push('Privacy Policy v2 row ≠ the approved row');
  if (/phoneVerified|"Verified"/.test(S.copy) || !/phoneNotVerified: "Not verified",/.test(S.copy)) p.push('the number must show "Not verified"');
  return p;
}

function ob05(M = SV, S = SRC) {
  const p = [];
  const ok = (raw, want) => JSON.stringify(M.parseSurveyField(raw)) === JSON.stringify(want);
  const cases = [
    ['{"reason":"privacy","used_for":"weeks"}', { reason: 'privacy', used_for: 'weeks' }],
    ['{"reason":"bogus","stay":"hindi","x":"free text"}', { stay: 'hindi' }],
    ['{"reason":"bogus"}', null], ['[]', null], ['null', null], ['not json', null], ['', null], [null, null], [{ reason: 'privacy' }, null],
    [JSON.stringify({ reason: 'privacy', pad: 'x'.repeat(300) }), null],
  ];
  for (const [raw, want] of cases) if (!ok(raw, want)) p.push(`parseSurveyField(${String(raw).slice(0, 40)}) = ${JSON.stringify(M.parseSurveyField(raw))}`);
  if (JSON.stringify(M.surveyPayload([null, null, null, null])) !== 'null' || JSON.stringify(M.surveyPayload(['bugs', 'nope', null, 'yes'])) !== '{"reason":"bugs","come_back":"yes"}') p.push('surveyPayload');
  for (const q of M.SURVEY) {
    const list = q.choices.map((c) => `'${c.code}'`).join(', ');
    if (!S.m188.includes(`${q.id} IS NULL OR ${q.id} IN (${list})`)) p.push(`188 table CHECK for ${q.id} ≠ the TS codes`);
    if (!new RegExp(`p_survey ->> '${q.id}'\\s+IN \\(${list.replace(/[()]/g, '\\$&')}\\) THEN p_survey ->> '${q.id}' END`).test(S.m188)) p.push(`188 function list for ${q.id} ≠ the TS codes`);
  }
  return p;
}

function ob06(D = DEL, S = SRC) {
  const p = [];
  if (D.UNDO_DAYS !== 15) p.push(`UNDO_DAYS ${D.UNDO_DAYS}`);
  const req = fnBody(S.m188, 'fn_request_account_deletion', 'CREATE FUNCTION') || '';
  if (!/erase_after\s*=?[^;]*now\(\) \+ interval '15 days'|now\(\) \+ interval '15 days'/.test(req) || /interval '7 days'/.test(req)) p.push('188 request ≠ 15 days');
  for (const k of ['screens', 'section']) {
    const t = noComments(S[k]).replace('Refund only within 7 days of buying', '');
    if (/\b7 days\b|seven days/i.test(t)) p.push(`${F[k]}: "7 days" left`);
  }
  return p;
}

function ob07(M = SP, Q = SCHEMA, S = SRC) {
  const p = [];
  for (let v = -5; v <= 700; v++) {
    const want = v >= 10 && v <= 600 && v % 5 === 0;
    if (M.isOwnTime(v) !== want) { p.push(`isOwnTime(${v})`); break; }
  }
  if (![...M.STUDY_MINUTES].every((m) => M.isOwnTime(m))) p.push('a preset outside the rule');
  if (!S.m187.includes('CHECK (daily_minutes IS NULL OR (daily_minutes BETWEEN 10 AND 600 AND daily_minutes % 5 = 0));')) p.push('187 minutes CHECK');
  if (!S.m187.includes('IF p_daily_minutes IS NOT NULL AND (p_daily_minutes < 10 OR p_daily_minutes > 600 OR p_daily_minutes % 5 <> 0) THEN')) p.push('187 function minutes rule');
  const list = [...Q.QUALIFICATIONS].map((x) => `'${x}'`).join(', ');
  if (list !== "'10th', '12th', 'graduate', 'postgraduate'") p.push(`QUALIFICATIONS ${list}`);
  if (!S.m187.includes(`CHECK (qualification IS NULL OR qualification IN (${list}));`)) p.push('187 qualification CHECK ≠ QUALIFICATIONS');
  if (!S.m187.includes(`IF p_qualification IS NOT NULL AND p_qualification NOT IN (${list}) THEN`)) p.push('187 fn_save_onboarding list ≠ QUALIFICATIONS');
  return p;
}

function ob08(S = SRC) {
  const p = [];
  const cmp = (label, a, b, removedOk, addedOk) => {
    if (!a || !b) return p.push(`${label}: body not found`);
    const { removed, added } = lineDiff(a, b);
    const badR = removed.filter((l) => !removedOk.some((rx) => rx.test(l)));
    const badA = added.filter((l) => !addedOk.some((rx) => rx.test(l)));
    if (badR.length || badA.length) p.push(`${label}: unexpected change — removed ${JSON.stringify(badR).slice(0, 200)} added ${JSON.stringify(badA).slice(0, 200)}`);
  };
  cmp('fn_save_onboarding 177 → 187', fnBody(S.m177, 'fn_save_onboarding', 'CREATE FUNCTION'), fnBody(S.m187, 'fn_save_onboarding'),
    [/^CREATE FUNCTION public\.fn_save_onboarding\($/, /NOT IN \('10th', '12th', 'graduate'\) THEN$/],
    [/^CREATE OR REPLACE FUNCTION public\.fn_save_onboarding\($/, /NOT IN \('10th', '12th', 'graduate', 'postgraduate'\) THEN$/]);
  cmp('fn_save_study_plan 183 → 187', fnBody(S.m183, 'fn_save_study_plan', 'CREATE FUNCTION'), fnBody(S.m187, 'fn_save_study_plan'),
    [/^CREATE FUNCTION public\.fn_save_study_plan\($/, /^\s*IF p_daily_minutes IS NOT NULL AND p_daily_minutes NOT IN \(30, 60, 90, 120\) THEN$/, /^\s*--/],
    [/^CREATE OR REPLACE FUNCTION public\.fn_save_study_plan\($/, /^\s*IF p_daily_minutes IS NOT NULL AND \(p_daily_minutes < 10 OR p_daily_minutes > 600 OR p_daily_minutes % 5 <> 0\) THEN$/, /^\s*--/]);
  const surveyBlock = /^\s*(--.*|v_s\s+text\[\];|IF p_survey IS NOT NULL.*|v_s := ARRAY\[|CASE WHEN p_survey ->> '\w+'\s+IN \(.*\) THEN p_survey ->> '\w+' END[,\]]*;?|IF num_nonnulls\(v_s\[1\], v_s\[2\], v_s\[3\], v_s\[4\]\) > 0 THEN|INSERT INTO public\.account_deletion_survey \(answered_month, reason, used_for, stay, come_back\)|VALUES \(date_trunc\('month', pg_catalog\.now\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date, v_s\[1\], v_s\[2\], v_s\[3\], v_s\[4\]\);|END IF;)$/;
  cmp('fn_request_account_deletion 181 → 188', fnBody(S.m181, 'fn_request_account_deletion', 'CREATE FUNCTION'), fnBody(S.m188, 'fn_request_account_deletion', 'CREATE FUNCTION'),
    [/^CREATE FUNCTION public\.fn_request_account_deletion\(p_understood boolean\)$/, /interval '7 days'/, /^\s*--/],
    [/^CREATE FUNCTION public\.fn_request_account_deletion\(p_understood boolean, p_survey jsonb DEFAULT NULL\)$/, /interval '15 days'/, surveyBlock]);
  cmp('fn_erase_next_account 181 → 188', fnBody(S.m181, 'fn_erase_next_account', 'CREATE FUNCTION'), fnBody(S.m188, 'fn_erase_next_account'),
    [/^CREATE FUNCTION public\.fn_erase_next_account\(\)$/, /^\s*--/],
    [/^CREATE OR REPLACE FUNCTION public\.fn_erase_next_account\(\)$/, /^\s*--/, /^\s*DELETE FROM public\.account_deletion_survey$/, /^\s*WHERE answered_month <= \(date_trunc\('month', pg_catalog\.now\(\) AT TIME ZONE 'Asia\/Kolkata'\) - interval '12 months'\)::date;$/]);
  // the survey insert never carries an id of the account and is reached only for a NEW request (after ALREADY_PENDING)
  const req = fnBody(S.m188, 'fn_request_account_deletion', 'CREATE FUNCTION') || '';
  const ins = req.indexOf('INSERT INTO public.account_deletion_survey');
  if (ins < 0 || req.indexOf("'ALREADY_PENDING'") < 0 || req.indexOf("'ALREADY_PENDING'") > ins || req.indexOf('REAUTH_REQUIRED') > ins) p.push('the survey row is not written only for a new, re-checked request');
  if (/account_deletion_survey \([^)]*(user|uid|email|name|id)\b/.test(req)) p.push('the survey insert names an account column');
  return p;
}

function ob09(S = SRC, gen = genCheck) {
  const p = [];
  const g = gen();
  if (g) p.push(g);
  const sha = crypto.createHash('sha256').update(S.v1, 'utf8').digest('hex');
  if (sha !== V1_SHA) p.push('LEGAL_PAGES_v1.md changed (v1 must stay the published text)');
  const on = (S.v2.match(/^<!-- RENDER ONLY WHEN ACCOUNT DELETION IS ON -->$/gm) || []).length;
  const off = (S.v2.match(/^<!-- RENDER ONLY WHEN ACCOUNT DELETION IS OFF -->$/gm) || []).length;
  if (on !== 4 || off !== 3) p.push(`deletion blocks ${on} ON / ${off} OFF (want 4 / 3)`);
  const must = [
    '### 1.7 Your content and Courage ID',
    '- Every account gets a Courage ID (your username). Other users see your Courage ID, never your real name or email address.',
    'You can close your account at any time from Settings → Account or by writing to ',
    'When you delete your account in Settings, it is paused for 15 days first. During those 15 days you cannot use the account. To keep it, sign in within the 15 days and tap "Restore my account"; signing in alone does not restore it. After 15 days the account is deleted and cannot be restored.',
    '| Preparation profile | Target exams, content language, exam dates, daily study time, highest qualification, state | Show the right exams, content and revision plan | Consent |',
    '| Deletion feedback (optional) | Your answers to up to 4 multiple-choice questions when you delete your account, for example why you are leaving | Improve Courage Library | Consent |',
    '| Deletion feedback | 12 months, stored without your name, email, Courage ID or account ID, so it does not identify you |',
    '- **Erase** it by deleting your account (Settings → Account → Delete my account; you can restore it within 15 days) or by writing to us;',
  ];
  for (const m of must) if (!S.v2.includes(m)) p.push(`v2 lacks: ${m.slice(0, 70)}`);
  if (/Account settings|username\. Other users see your username/.test(S.v2.replace(/^#[^\n]*\n/, ''))) p.push('v2 still says "Account settings" / "username"');
  for (const k of ['terms', 'privacy']) if (!/v2Date=\{legalV2Date\(\)\} deletion=\{isAccountDeletionEnabled\(\)\}/.test(S[k])) p.push(`${F[k]} does not pass the switches`);
  return p;
}
function genCheck() {
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/content/legal-pages-1-gen.cjs'), '--check'], { cwd: ROOT, stdio: 'pipe' });
    return null;
  } catch {
    return 'content/legal is not up to date with the .md files (run scripts/content/legal-pages-1-gen.cjs)';
  }
}

function ob10(app = APP, S = SRC) {
  const p = [];
  for (const [f, s] of Object.entries(app)) if (f !== 'types/database.ts' && /account_deletion_survey/.test(noComments(s))) p.push(`${f} names the survey table`);
  const users = Object.entries(app).filter(([, s]) => /SURVEY_STORAGE_KEY/.test(noComments(s))).map(([f]) => f).sort();
  if (JSON.stringify(users) !== JSON.stringify([F.confirmForm, F.flow, 'lib/settings/delete-survey.ts'].sort())) p.push(`the storage key is used in ${users.join(', ')}`);
  const cf = noComments(S.confirmForm);
  if (!/const p = parseSurveyField\(window\.sessionStorage\.getItem\(SURVEY_STORAGE_KEY\)\);\s*window\.sessionStorage\.removeItem\(SURVEY_STORAGE_KEY\);/.test(cf)) p.push('the confirm form does not check + remove the stored answers');
  if (/localStorage|document\.cookie|searchParams|\?survey=/.test(noComments(S.flow) + cf)) p.push('the answers leave sessionStorage (URL / cookie / localStorage)');
  return p;
}

function ob11(S = SRC) {
  const p = [];
  const w = noComments(S.wrangler);
  if (!/"ACCOUNT_DELETION_ENABLED": "false",/.test(w)) p.push('ACCOUNT_DELETION_ENABLED is not "false"');
  if (!/"LEGAL_V2_DATE": "",/.test(w)) p.push('LEGAL_V2_DATE is not empty (the owner sets it 7 days after the notice e-mail)');
  return p;
}

function ob12(ci = SRC.ci, pin = SRC.pin) {
  const p = [];
  if (!/q ONBOARD-FIX-1-B node scripts\/test_onboard_fix1_b\.cjs \|\| fail=1/.test(ci) || !/q ONBOARD-FIX-1-B-SELFTEST node scripts\/test_onboard_fix1_b\.cjs --self-test \|\| fail=1/.test(ci)) p.push('not in the CI offline list');
  if (!/"ONBOARD-FIX-1-B"/.test(pin) || !/"ONBOARD-FIX-1-B-SELFTEST"/.test(pin)) p.push('not in the CI-SPEED-1 pin');
  return p;
}

const CHECKS = [
  ['OB-01 phone rule: Indian mobiles only, = the 187 CHECK', () => ob01()],
  ['OB-02 phone only with the v2 legal text (LEGAL_V2_DATE): read, popup and action', () => ob02()],
  ['OB-03 PHONE-NO-READERS (app): one own-row read, no select * on user_profiles', () => ob03()],
  ['OB-04 the approved phone text verbatim (Settings EN + HI, Privacy v2), "Not verified"', () => ob04()],
  ['OB-05 survey: fixed codes only; TS codes = 188 CHECKs = 188 function lists', () => ob05()],
  ['OB-06 15 days: UNDO_DAYS = 188; no "7 days" in the deletion copy', () => ob06()],
  ['OB-07 study time + qualification: TS = 187 CHECKs = 187 functions', () => ob07()],
  ['OB-08 migration bodies = 177 / 183 / 181 + the marked changes only', () => ob08()],
  ['OB-09 legal v2: generated, v1 untouched, approved sentences, 4 ON / 3 OFF blocks, pages pass the switches', () => ob09()],
  ['OB-10 the survey reaches the database only inside the request (sessionStorage, one key, read once)', () => ob10()],
  ['OB-11 switches: ACCOUNT_DELETION_ENABLED "false", LEGAL_V2_DATE ""', () => ob11()],
  ['OB-12 wiring: CI offline list + CI-SPEED-1 pin', () => ob12()],
];

const brk = (s, a, b) => {
  if (!s.includes(a)) return `\u0000ANCHOR-MISSING:${a.slice(0, 50)}`;
  return s.split(a).join(b);
};
const withM = (M, k, v) => ({ ...M, [k]: v });
const guard = (fn) => () => {
  const p = fn();
  return p;
};
const sw = (k, a, b) => ({ ...SRC, [k]: brk(SRC[k], a, b) });
const NCS = [
  ['N-1 a +92 number accepted → OB-01', () => ob01(withM(PH, 'normalisePhone', (v) => (typeof v === 'string' && /^\+?\d{12}$/.test(v.replace(/\s/g, '')) ? '+' + v.replace(/\D/g, '') : PH.normalisePhone(v))))],
  ['N-2 the 187 CHECK widened → OB-01', () => ob01(PH, sw('m187', "phone ~ '^\\+91[6-9][0-9]{9}$'", "phone ~ '^\\+[0-9]{8,15}$'"))],
  ['N-3 "true" turns v2 on → OB-02', () => ob02(withM(LV, 'legalV2Date', (env) => (env.LEGAL_V2_DATE === 'true' ? '2027-01-01' : LV.legalV2Date(env))))],
  ['N-4 the phone read while off → OB-02', () => ob02(LV, sw('page', 'phoneEnabled ? loadOwnPhone(supabase, user.id) : Promise.resolve(null)', 'loadOwnPhone(supabase, user.id)'))],
  ['N-5 the phone popup always there → OB-02', () => ob02(LV, sw('account', '{data.phoneEnabled && (\n        <Popup name="phone"', '{(\n        <Popup name="phone"'))],
  ['N-6 the phone action without the switch → OB-02', () => ob02(LV, sw('actions', '  if (!isLegalV2Live()) return { code: "DISABLED" };\n  const supabase = await createServerSupabaseClient();\n  const s = await sessionUser(supabase);\n  if (!s.ok) return { code: s.code };\n  // removing', '  const supabase = await createServerSupabaseClient();\n  const s = await sessionUser(supabase);\n  if (!s.ok) return { code: s.code };\n  // removing'))],
  ['N-7 a profile read with the phone → OB-03', () => ob03({ ...APP, 'lib/profile/x.ts': 'const r = sb.from("user_profiles").select("username, phone");' })],
  ['N-8 select * on user_profiles → OB-03', () => ob03({ ...APP, 'lib/leaderboard/x.ts': 'const r = sb.from("user_profiles").select("*");' })],
  ['N-8b the ensureProfile row used → OB-03', () => ob03({ ...APP, 'app/(site)/auth/otp-actions.ts': brk(APP['app/(site)/auth/otp-actions.ts'], 'await UserProfileService.ensureProfile(data.user);', 'const prof = await UserProfileService.ensureProfile(data.user);') })],
  ['N-8c getProfileById called → OB-03', () => ob03({ ...APP, 'lib/x.ts': 'const p = await UserProfileService.getProfileById(id);' })],
  ['N-8d the own-row read widened → OB-03', () => ob03({ ...APP, [UPS]: brk(APP[UPS], '.select("*").eq("id", user.id).maybeSingle()', '.select("*").limit(5)') })],
  ['N-9 "Not used for marketing" dropped from Settings → OB-04', () => ob04(sw('copy', ' Not used for marketing.', ''))],
  ['N-10 the HI line reworded → OB-04', () => ob04(sw('copy', 'मार्केटिंग के लिए उपयोग नहीं होता।', 'मार्केटिंग के लिए उपयोग हो सकता है।'))],
  ['N-11 "Verified" shown → OB-04', () => ob04(sw('copy', 'phoneNotVerified: "Not verified",', 'phoneNotVerified: "Verified",'))],
  ['N-12 free text kept in the survey → OB-05', () => ob05(withM(SV, 'parseSurveyField', (raw) => { try { return JSON.parse(raw); } catch { return null; } }))],
  ['N-13 a TS code missing from 188 → OB-05', () => ob05(SV, sw('m188', "come_back IS NULL OR come_back IN ('yes', 'maybe', 'no')", "come_back IS NULL OR come_back IN ('yes', 'no')"))],
  ['N-14 UNDO_DAYS back to 7 → OB-06', () => ob06({ ...DEL, UNDO_DAYS: 7 })],
  ['N-15 "7 days" in the deletion copy → OB-06', () => ob06(DEL, sw('screens', 'You have ${UNDO_DAYS} days to change your mind.', 'You have 7 days to change your mind.'))],
  ['N-16 own time 1 minute → OB-07', () => ob07(withM(SP, 'isOwnTime', (v) => Number.isInteger(v) && v >= 1 && v <= 600))],
  ['N-17 postgraduate missing from fn_save_onboarding → OB-07', () => ob07(SP, SCHEMA, sw('m187', "NOT IN ('10th', '12th', 'graduate', 'postgraduate') THEN", "NOT IN ('10th', '12th', 'graduate') THEN"))],
  ['N-18 another change in fn_save_onboarding → OB-08', () => ob08(sw('m187', 'SECURITY DEFINER\nSET search_path TO \'\'\nAS $function$\nDECLARE', 'SECURITY DEFINER\nSET search_path TO \'\'\nAS $function$\nDECLARE\n    v_extra int;'))],
  ['N-19 the request refusals changed in 188 → OB-08', () => ob08(sw('m188', "'REAUTH_REQUIRED'", "'REAUTH_SKIPPED'"))],
  ['N-20 the survey row with the account id → OB-08', () => ob08(sw('m188', 'INSERT INTO public.account_deletion_survey (answered_month, reason, used_for, stay, come_back)', 'INSERT INTO public.account_deletion_survey (answered_month, reason, used_for, stay, come_back, user_id)'))],
  ['N-21 v1 edited → OB-09', () => ob09({ ...SRC, v1: SRC.v1 + '\n' }, () => null)],
  ['N-22 the 15-day paragraph without its marker → OB-09', () => ob09(sw('v2', '<!-- RENDER ONLY WHEN ACCOUNT DELETION IS ON -->\nWhen you delete', 'When you delete'), () => null)],
  ['N-23 the generated file stale → OB-09', () => ob09(SRC, () => 'stale')],
  ['N-24 a page without the switches → OB-09', () => ob09(sw('privacy', ' v2Date={legalV2Date()} deletion={isAccountDeletionEnabled()}', ''), () => null)],
  ['N-25 app code writes the survey table → OB-10', () => ob10({ ...APP, 'lib/x.ts': 'sb.from("account_deletion_survey").insert({});' })],
  ['N-26 the answers left in storage → OB-10', () => ob10(APP, sw('confirmForm', '      window.sessionStorage.removeItem(SURVEY_STORAGE_KEY);\n', ''))],
  ['N-27 the answers in the URL → OB-10', () => ob10(APP, sw('flow', 'window.location.assign(DELETE_START_PATH);', 'window.location.assign(`${DELETE_START_PATH}?survey=${JSON.stringify(s.answers)}`);'))],
  ['N-28 deletion switched on → OB-11', () => ob11(sw('wrangler', '"ACCOUNT_DELETION_ENABLED": "false",', '"ACCOUNT_DELETION_ENABLED": "true",'))],
  ['N-29 LEGAL_V2_DATE set → OB-11', () => ob11(sw('wrangler', '"LEGAL_V2_DATE": "",', '"LEGAL_V2_DATE": "2027-01-09",'))],
  ['N-30 not in the CI list → OB-12', () => ob12(SRC.ci.replace('q ONBOARD-FIX-1-B node', 'q ONBOARD-FIX-1-X node'))],
].map(([n, fn]) => [n, guard(fn)]);

let failed = 0;
if (!SELF) {
  for (const [name, fn] of CHECKS) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    if (p.length) failed++;
    console.log(`  ${p.length ? 'FAIL' : 'PASS'}  ${name}${p.length ? '\n        ' + p.join('; ').slice(0, 1500) : ''}`);
  }
  console.log(`\nONBOARD-FIX-1-B: ${CHECKS.length - failed}/${CHECKS.length} passed`);
} else {
  for (const [name, fn] of NCS) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    const anchorMissing = Object.values(SRC).some(() => false) || p.some((x) => /ANCHOR-MISSING|threw:/.test(x));
    const fires = p.length > 0 && !anchorMissing;
    if (!fires) failed++;
    console.log(`  ${fires ? 'PASS' : 'FAIL'}  ${name}${fires ? '' : ' — the check did NOT fail cleanly: ' + p.join('; ').slice(0, 300)}`);
  }
  console.log(`\nONBOARD-FIX-1-B-SELFTEST: ${NCS.length - failed}/${NCS.length} negative controls fire`);
}
process.exit(failed ? 1 : 0);
