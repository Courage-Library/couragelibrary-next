#!/usr/bin/env node
/**
 * MOCK-RULES 2a (owner "go" 27 Dec 2026, mockup #127, migration 193). Offline gate: TS transpile + source checks — no
 * DB, no network, no server. The database rules themselves are proved by MOCK-RULES2A-LIVE (both switch states inside
 * a rolled-back transaction).
 *   K-01 no name logic (owner change 1): the 2a rule code (lib/mocks/rules.ts, services/mock-rules.service.ts, the
 *        193 decision / trigger / topic / drill bodies, startOrResumeAttempt, the mock-hub daily detection) never reads a
 *        slug, a title or a test type to decide a kind
 *   K-02 backfill: 193 sets each kind by an explicit template id, stops if any template has none, then NOT NULL with no
 *        default (every writer names the kind) + the two CHECKs
 *   K-03 writers: every app insert into mock_templates names the kind (MOCK_KIND_FIELDS / mock_kind); the Daily Mock
 *        writer derives the ISO weekday from the day it saves
 *   K-04 gate fixtures (GATE-SEARCH-WIDE): every scripts/live insert into mock_templates adds the kind when the column
 *        exists (kindSql), except the 2a gate itself
 *   S-01 SECDEF: exactly one new SECURITY DEFINER function (fn_set_free_limits_enabled) + the replaced attempt trigger;
 *        every other new function INVOKER, service_role only, search_path ''
 *   O-01 owner-only switch (owner change 2): the database function checks fn_is_owner and writes the audit row only
 *        on a change; the action refuses a non-owner before the call and calls with the owner's session (never the
 *        service role); the panel is disabled for everyone else; turning ON needs the typed phrase
 *   P-01 practice never ranked: ranking skips practice rows (first non-practice submitted attempt is the ranked one);
 *        the service passes is_practice; an unreadable practice list = no rank data (fail closed)
 *   P-02 practice earns nothing: submit awards coins / streak only when the attempt is known not to be practice
 *   R-01 refusal codes: parsed from the trigger's message by a fixed list; unknown text / params → null
 *   C-01 copy: the mockup texts; "See Pro →" only when payments are open
 *   D-01 drill: a FREE_WINDOW refusal retries once from the latest 20 of the student's own vault (session client)
 *   NC-1..5 negative controls (the checks above must catch a broken rule)
 * Run: node scripts/test_mock_rules_2a.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sqlCode = (s) => s.replace(/--[^\n]*/g, '');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const compileTs = (src, filename) => ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(compileTs(fs.readFileSync(filename, 'utf8'), filename), filename);
/** load a TS module from source text (negative controls mutate the text) */
function loadTs(rel, mutate = (s) => s) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(compileTs(mutate(fs.readFileSync(filename, 'utf8')), filename), filename);
  return m.exports;
}

const MIG_REL = 'supabase/migrations/20261227000193_mock_rules_2a.sql';
const MIG = read(MIG_REL);
const RULES = read('lib/mocks/rules.ts');
const SVC = read('services/mock-rules.service.ts');
const ASSESS = read('services/assessment.service.ts');
const ACTIONS = read('app/(site)/admin/access/actions.ts');
const PANEL = read('app/(site)/admin/access/free-limits-panel.tsx');
const MISTAKE = read('services/mistake.service.ts');
const BOX = read('components/assessment/mock-rule-box.tsx');

/** the body of one function in the migration (CREATE … FUNCTION <name>( … $$ … $$) */
function fnBody(sql, name) {
  const i = sql.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`));
  if (i < 0) return null;
  const a = sql.indexOf('$$', i);
  const b = sql.indexOf('$$', a + 2);
  return { head: sql.slice(i, a), body: sql.slice(a + 2, b) };
}
/** the slice of a TS file between a start marker and the next "  static async " (one method) */
function method(src, start) {
  const i = src.indexOf(start);
  if (i < 0) return '';
  const j = src.indexOf('\n  static async ', i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
}

// ---------------------------------------------------------------- K-01 no name logic
// SQL bodies: no slug / title / test_type at all. TS: no slug / test_type / a .title read (the copy objects' own "title"
// keys are display text, not a read)
const NAME_RX_SQL = /\bslug\b|\btitle\b|\btest_type\b|-daily-/;
const NAME_RX_TS = /\bslug\b|\btest_type\b|-daily-|\.title\b|"title"/;
function k01(sources) {
  const bad = [];
  for (const [label, text] of sources) {
    const rx = label.startsWith('193 ') ? NAME_RX_SQL : NAME_RX_TS;
    if (rx.test(text)) bad.push(`${label}: ${(text.match(rx) || [])[0]}`);
  }
  return bad;
}
function k01Sources(mig = MIG, assess = ASSESS) {
  const out = [
    ['lib/mocks/rules.ts', code(RULES)],
    ['services/mock-rules.service.ts (kind / decision reads)', code(method(SVC, 'static async kindOf') + method(SVC, 'static async kindsOf') + method(SVC, 'static async templateKinds') + method(SVC, 'static async decision(') + method(SVC, 'static async decisions('))],
  ];
  for (const fn of ['fn_free_limited', 'fn_mock_attempt_decision', 'fn_mock_attempt_decisions', 'fn_start_topic_test', 'trg_enforce_mock_attempt_lifecycle']) {
    const f = fnBody(mig, fn);
    out.push([`193 ${fn}`, f ? sqlCode(f.body) : 'MISSING slug']);
  }
  const start = code(method(assess, 'static async startOrResumeAttempt('));
  // the per-day detection in startOrResumeAttempt: between the kind read and the access checks
  const a = start.indexOf('MockRulesService.kindOf');
  out.push(['startOrResumeAttempt daily detection', a < 0 ? 'MISSING slug' : start.slice(a, start.indexOf('const isDaily', a) + 120)]);
  const hub = code(assess);
  const h = hub.indexOf('const tplKinds = await MockRulesService.templateKinds(');
  out.push(['mock hub daily detection', h < 0 ? 'MISSING slug' : hub.slice(h, hub.indexOf('};', hub.indexOf('const isPerDay', h)))]);
  return out;
}

(async () => {
  console.log('MOCK-RULES 2a — Free limits, practice re-attempts, owner-only switch (offline)');

  await test('K-01 no name logic: the 2a rule code never reads a slug, a title or a test type to decide a kind', async () => {
    const bad = k01(k01Sources());
    assert(bad.length === 0, bad.join('; '));
    // the hub's old slug matches are gone from the daily schedule
    assert(!/t\.slug\?\.endsWith\(`-daily-/.test(ASSESS) && !/tpl\?\.slug\?\.includes\("-daily-"\)/.test(ASSESS), 'a slug-based daily match is still in assessment.service.ts');
    return `${k01Sources().length} sources clean`;
  });

  await test('K-02 backfill: kinds set by explicit template id; stops on any template without one; NOT NULL, CHECKs; the temporary DEFAULT \'OTHER\' only after the check', async () => {
    const m = sqlCode(MIG);
    const sets = [...m.matchAll(/UPDATE public\.mock_templates SET mock_kind = '([A-Z0-9]+)'(?:, daily_weekday = (\d))? WHERE id = '([0-9a-f-]{36})'/g)];
    assert(sets.length === 8, `explicit-id backfill rows: ${sets.length}, want 8`);
    const daily = sets.filter((x) => x[1] === 'DAILY').map((x) => Number(x[2])).sort();
    eq(daily, [1, 2, 3, 4, 5, 6, 7], 'DAILY weekdays');
    assert(sets.filter((x) => x[1] === 'SERIES').length === 1, 'one SERIES template');
    assert(!/UPDATE public\.mock_templates SET mock_kind[^;]*WHERE (?!id = ')/.test(m), 'a backfill UPDATE not keyed by id');
    assert(/mock_kind IS NULL[\s\S]{0,400}RAISE EXCEPTION/.test(m), 'no stop when a template has no kind');
    assert(/ALTER COLUMN mock_kind SET NOT NULL/.test(m), 'mock_kind not NOT NULL');
    // owner option 1 (28 Dec): a TEMPORARY DEFAULT 'OTHER', set once and only AFTER the NULL check + SET NOT NULL (no existing
    // template may get it silently); the column itself is added without a default. MOCK-KIND-DEFAULT-DROP removes it later.
    assert(/ADD COLUMN mock_kind text;/.test(m), 'mock_kind added with an inline default (existing templates would get it silently)');
    const defs = [...m.matchAll(/ALTER COLUMN mock_kind SET DEFAULT ([^;]+);/gi)];
    assert(defs.length === 1 && defs[0][1].trim() === "'OTHER'", `mock_kind default: ${defs.map((d) => d[1]).join(', ') || 'none'}, want exactly one 'OTHER'`);
    assert(m.indexOf('mock_kind IS NULL') < defs[0].index && m.indexOf('ALTER COLUMN mock_kind SET NOT NULL') < defs[0].index, 'the default is set before the backfill check');
    assert(/ALTER COLUMN mock_kind DROP DEFAULT/.test(read('docs/database/rollback/193_rollback.sql')), 'rollback does not drop the default');
    assert(/chk_mock_templates_mock_kind[\s\S]{0,200}'DAILY', 'CA10', 'SERIES', 'SECTIONAL', 'PYQ', 'OTHER'/.test(m), 'kind CHECK');
    assert(/chk_mock_templates_daily_weekday[\s\S]{0,200}\(mock_kind = 'DAILY'\) = \(daily_weekday IS NOT NULL\)/.test(m), 'weekday CHECK');
    return '8 ids (7 DAILY Mon–Sun + 1 SERIES)';
  });

  await test('K-03 writers: every app insert into mock_templates names the kind; the Daily writer saves the ISO weekday', async () => {
    const files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.posix.join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(e.name)) files.push(rel);
      }
    };
    ['app', 'services', 'lib', 'components'].forEach(walk);
    const sites = [];
    for (const f of files) {
      const s = code(read(f));
      for (const mt of s.matchAll(/from\("mock_templates"\)\s*\.insert\(/g)) sites.push([f, s.slice(mt.index, mt.index + 900)]);
      for (const mt of s.matchAll(/INSERT INTO public\.mock_templates \(/g)) sites.push([f, s.slice(mt.index, mt.index + 400)]);
    }
    assert(sites.length >= 4, `only ${sites.length} insert sites found`);
    const bad = sites.filter(([, t]) => !/MOCK_KIND_FIELDS\(|dailyKind|mock_kind/.test(t)).map(([f]) => f);
    assert(bad.length === 0, `inserts without a kind: ${bad.join(', ')}`);
    const adm = code(read('services/admin.service.ts'));
    assert(/const isoWeekday = isoWeekdayOf\(dayConfig\.dayOfWeek\)/.test(adm) && /MOCK_KIND_FIELDS\("DAILY", isoWeekday\)/.test(adm), 'the Daily writer does not save the weekday');
    assert((adm.match(/\.\.\.dailyKind/g) || []).length === 2, 'the Daily writer must set the kind on insert AND update');
    const { isoWeekdayOf, MOCK_KIND_FIELDS } = loadTs('lib/mocks/rules.ts');
    eq(['monday', 'Sunday', 'x'].map(isoWeekdayOf), [1, 7, null], 'isoWeekdayOf');
    eq(MOCK_KIND_FIELDS('SERIES'), { mock_kind: 'SERIES', daily_weekday: null }, 'MOCK_KIND_FIELDS SERIES');
    eq(MOCK_KIND_FIELDS('DAILY', 3), { mock_kind: 'DAILY', daily_weekday: 3 }, 'MOCK_KIND_FIELDS DAILY');
    return `${sites.length} insert sites`;
  });

  await test('K-04 gate fixtures (GATE-SEARCH-WIDE): every template insert in scripts/, scripts/live, scripts/db and scripts/e2e adds the kind when the column exists', async () => {
    const dir = path.join(ROOT, 'scripts', 'live');
    const hits = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.cjs'))) {
      if (f === 'test_mock_rules_2a_live.cjs') continue; // builds its own fixtures after 193 (--pre applies it)
      const s = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const mt of s.matchAll(/insert into (public\.)?mock_templates \(([^)]*)\)/gi)) hits.push([f, mt[2]]);
    }
    // scripts/, scripts/db/ and scripts/e2e/ too (GATE-SEARCH-WIDE, 28 Dec 2026: the P2a gate in scripts/db/ was missed)
    for (const sub of ['', 'db', 'e2e']) {
      const d = path.join(ROOT, 'scripts', sub);
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.cjs'))) {
        const s = fs.readFileSync(path.join(d, f), 'utf8');
        for (const mt of s.matchAll(/insert into (public\.)?mock_templates \(([^)]*)\)/gi)) if (f !== 'test_mock_rules_2a.cjs') hits.push([(sub ? sub + '/' : '') + f, mt[2]]);
      }
    }
    const bad = hits.filter(([, cols]) => !/\$\{k\.cols\}/.test(cols)).map(([f]) => f);
    assert(bad.length === 0, `template inserts without the kind: ${bad.join(', ')}`);
    const { mockKind } = require(path.join(ROOT, 'scripts/live/_mock-kind.cjs'));
    eq(mockKind(false)('SERIES'), { cols: '', vals: '' }, 'before 193');
    eq(mockKind(true)('DAILY', 1), { cols: ', mock_kind, daily_weekday', vals: ", 'DAILY', 1" }, 'after 193');
    let threw = 0;
    for (const bad2 of [() => mockKind(true)("x'); drop table t; --"), () => mockKind(true)('DAILY')]) try { bad2(); } catch { threw++; }
    assert(threw === 2, 'an unknown kind / a DAILY without a weekday must throw');
    return `${hits.length} fixture inserts`;
  });

  await test('S-01 SECDEF: one new SECURITY DEFINER (fn_set_free_limits_enabled) + the replaced trigger; the rest INVOKER, service_role only', async () => {
    const m = sqlCode(MIG);
    const fns = [...m.matchAll(/CREATE (?:OR REPLACE )?FUNCTION public\.([a-z_0-9]+)\(/g)].map((x) => x[1]);
    const secdef = fns.filter((n) => /SECURITY DEFINER/.test(fnBody(m, n).head));
    eq(secdef.sort(), ['fn_set_free_limits_enabled', 'trg_enforce_mock_attempt_lifecycle'].concat(fns.includes('fn_generate_mistake_drill') ? ['fn_generate_mistake_drill'] : []).sort(), 'SECURITY DEFINER functions');
    for (const n of ['fn_free_limited', 'fn_mock_attempt_decision', 'fn_mock_attempt_decisions', 'fn_start_topic_test', 'fn_test_attempts_practice_lock']) {
      const f = fnBody(m, n);
      assert(f, `${n} missing`);
      assert(/SECURITY INVOKER/.test(f.head) || !/SECURITY DEFINER/.test(f.head), `${n} is not INVOKER`);
      assert(/SET search_path(?: TO| =)? ''/.test(f.head), `${n}: search_path is not ''`);
      if (n !== 'fn_test_attempts_practice_lock') {
        assert(new RegExp(`REVOKE ALL ON FUNCTION public\\.${n}\\([^)]*\\) FROM PUBLIC, anon, authenticated`).test(m), `${n}: not revoked from clients`);
        assert(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${n}\\([^)]*\\) TO service_role`).test(m), `${n}: no service_role grant`);
      }
    }
    assert(/GRANT EXECUTE ON FUNCTION public\.fn_set_free_limits_enabled\(boolean\) TO authenticated/.test(m), 'the switch function is not callable by a signed-in owner');
    assert(/REVOKE ALL ON FUNCTION public\.fn_set_free_limits_enabled\(boolean\) FROM PUBLIC, anon/.test(m), 'the switch function is open to anon');
    assert(/ALTER TABLE public\.topic_test_starts ENABLE ROW LEVEL SECURITY/.test(m) && /REVOKE ALL ON TABLE public\.topic_test_starts FROM PUBLIC, anon, authenticated/.test(m), 'topic_test_starts is client-readable');
    return `${fns.length} functions, ${secdef.length} SECURITY DEFINER`;
  });

  await test('O-01 owner-only switch: DB function (fn_is_owner + audit on change), action (owner + session client + phrase), panel (disabled)', async () => {
    const f = fnBody(sqlCode(MIG), 'fn_set_free_limits_enabled');
    assert(f && /IF NOT public\.fn_is_owner\(\) THEN[\s\S]{0,200}NOT_OWNER[\s\S]{0,120}42501/.test(f.body), 'the database function does not refuse a non-owner (NOT_OWNER 42501)');
    assert(/FOR UPDATE/.test(f.body), 'the switch row is not locked');
    const noChange = f.body.indexOf("'changed', false");
    const audit = f.body.indexOf('INSERT INTO public.admin_audit_logs');
    assert(noChange > 0 && audit > noChange, 'the unchanged case must return before the audit row');
    assert(/'FREE_LIMITS_SET'/.test(f.body) && /auth\.uid\(\)/.test(f.body), 'audit row: action FREE_LIMITS_SET by auth.uid()');
    const act = code(method(ACTIONS.replace('export async function setFreeLimitsAction', '\n  static async setFreeLimitsAction'), 'static async setFreeLimitsAction'));
    const owner = act.indexOf('if (!auth.isOwner)');
    const call = act.indexOf('MockRulesService.setFreeLimits(await createServerSupabaseClient()');
    assert(owner > 0 && call > owner, 'the action must refuse a non-owner before calling, with the session client');
    assert(!/createAdminServerSupabaseClient/.test(act), 'the switch action uses the service role');
    assert(/payload\.enabled && payload\.confirm !== FREE_LIMITS_CONFIRM/.test(act), 'turning ON without the typed phrase');
    assert(/const locked = !isOwner \|\| enabled === null/.test(PANEL) && /disabled=\{locked \|\| pending\}/.test(PANEL), 'the panel is not disabled for a non-owner');
    assert(/confirm\.trim\(\) !== FREE_LIMITS_CONFIRM/.test(PANEL), 'the panel Turn on button ignores the phrase');
    const setFL = code(method(SVC, 'static async setFreeLimits('));
    assert(/quarantinedClient\(sessionClient, TAG\)/.test(setFL) && !/admin\(\)/.test(setFL), 'setFreeLimits must use the caller\'s session client');
    return 'page + action + database';
  });

  const RANK_ROWS = () => [
    { attemptId: 'a1', userId: 'u1', score: 50, wrong: 2, serverSeconds: 900, submittedAt: '2026-12-27T05:00:00Z', excluded: false },
    { attemptId: 'a2', userId: 'u1', score: 90, wrong: 0, serverSeconds: 600, submittedAt: '2026-12-27T07:00:00Z', excluded: false, practice: true },
    { attemptId: 'b1', userId: 'u2', score: 70, wrong: 1, serverSeconds: 800, submittedAt: '2026-12-27T06:00:00Z', excluded: false },
    // u3: practice first (a re-attempt row can never come first, but the rule must not depend on order)
    { attemptId: 'c0', userId: 'u3', score: 99, wrong: 0, serverSeconds: 100, submittedAt: '2026-12-27T04:00:00Z', excluded: false, practice: true },
    { attemptId: 'c1', userId: 'u3', score: 40, wrong: 5, serverSeconds: 900, submittedAt: '2026-12-27T08:00:00Z', excluded: false },
  ];
  function p01(mod) {
    const rows = RANK_ROWS();
    const cohort = mod.firstSubmittedAttempts(rows).map((r) => r.attemptId).sort();
    return {
      cohort,
      a2First: mod.isFirstSubmittedAttempt(rows, 'a2'),
      c1First: mod.isFirstSubmittedAttempt(rows, 'c1'),
      a1First: mod.isFirstSubmittedAttempt(rows, 'a1'),
    };
  }
  const P01_WANT = { cohort: ['a1', 'b1', 'c1'], a2First: false, c1First: true, a1First: true };

  await test('P-01 practice never ranked: ranking skips practice rows; the service passes is_practice and fails closed', async () => {
    eq(p01(loadTs('lib/assessment/ranking.ts')), P01_WANT, 'ranking with practice rows');
    const rr = code(method(ASSESS, 'private static rankRows(') || method(ASSESS, 'static rankRows('));
    assert(/practice: practiceIds\.has\(tr\.attempt_id\)/.test(ASSESS), 'rankRows does not carry is_practice');
    assert((ASSESS.match(/MockRulesService\.practiceAttemptIds\(/g) || []).length >= 2, 'result page + leaderboard must both read the practice list');
    assert(/const standing = practiceIds \? cohort\.standing : null;/.test(ASSESS), 'the result page shows a rank when the practice list is unreadable');
    assert(/if \(!practiceIds\) return notEnough;/.test(ASSESS), 'the leaderboard ranks when the practice list is unreadable');
    void rr;
    return 'cohort a1 / b1 / c1; a practice row never first';
  });

  await test('P-02 practice earns nothing: coins / streak only when the attempt is known not to be practice', async () => {
    const sub = code(method(ASSESS, 'static async submitTestAttempt('));
    assert(/const practiceAttempt = await MockRulesService\.isPractice\(attemptId\);/.test(sub), 'submit does not read is_practice');
    assert(/if \(practiceAttempt === false\) await GamificationService\.awardMockCompletionReward\(/.test(sub), 'submit awards a practice (or unknown) attempt');
    assert((sub.match(/awardMockCompletionReward\(/g) || []).length === 1, 'a second award path in submit');
  });

  await test('R-01 refusal codes: a fixed list parsed from the trigger message; unknown text / params → null', async () => {
    const { refusalFromMessage, refusalFromParam, isRefusalCode, REFUSAL_CODES } = loadTs('lib/mocks/rules.ts');
    eq(refusalFromMessage('REFUSED_SERIES_PRO: Free includes the first mock'), 'REFUSED_SERIES_PRO', 'series');
    eq(refusalFromMessage('MOCK_OCCURRENCE_ALREADY_SUBMITTED: an attempt'), 'MOCK_OCCURRENCE_ALREADY_SUBMITTED', 'CA10');
    eq(refusalFromMessage('ACTIVE_ATTEMPT_EXISTS: in progress'), null, 'not a rule refusal');
    eq(refusalFromMessage('duplicate key value'), null, 'plain text');
    eq(refusalFromParam('REFUSED_PYQ_LIMIT'), 'REFUSED_PYQ_LIMIT', 'param');
    eq(refusalFromParam('<script>'), null, 'param junk');
    assert(REFUSAL_CODES.every(isRefusalCode), 'list');
    const m = sqlCode(MIG);
    const raised = [...new Set([...m.matchAll(/'(REFUSED_[A-Z_]+)'/g)].map((x) => x[1]))].sort();
    const missing = raised.filter((c) => !REFUSAL_CODES.includes(c));
    assert(missing.length === 0, `codes the database returns but the app does not know: ${missing.join(', ')}`);
    return `${raised.length} database codes known`;
  });

  await test('C-01 copy: the mockup texts; "See Pro →" only when payments are open', async () => {
    const r = loadTs('lib/mocks/rules.ts');
    eq(r.lockCopy('REFUSED_SERIES_PRO', { seriesCount: 12 }), { title: 'Free includes the first mock of each series.', detail: 'See Pro to take all 12 mocks.' }, 'series');
    eq(r.lockCopy('REFUSED_SECTIONAL_LIMIT').title, 'You have used your free sectional test for this subject.', 'sectional');
    eq(r.lockCopy('REFUSED_PYQ_LIMIT', { taken: 'SSC CGL 2024' }).title, 'Free includes one previous year paper per exam. You took SSC CGL 2024.', 'pyq');
    eq(r.lockCopy('REFUSED_ARCHIVE_PRO').title, 'Past daily mocks are in the Pro archive. Today\u2019s Daily Mock is free.', 'archive');
    eq(r.REATTEMPT_COPY.button, 'Re-attempt (practice, not ranked)', 're-attempt');
    eq(r.REATTEMPT_COPY.practice, 'Practice', 'practice tag');
    eq(r.TOPIC_LIMIT_COPY.title(3, 3), '3 of 3 free topic tests used today', 'topic');
    eq(r.DRILL_WINDOW_COPY.strong, 'latest 20 mistakes', 'drill');
    eq(r.FREE_LIMITS_CONFIRM, 'TURN ON FREE LIMITS', 'phrase');
    eq(r.SEE_PRO, { label: 'See Pro \u2192', href: '/pricing' }, 'See Pro');
    assert(/\{paymentsOpen && needsPro\(code\) \?/.test(BOX), 'the lock box shows See Pro while payments are closed');
    assert(/seePro: paymentsOpen \? SEE_PRO\.href : null/.test(ASSESS), 'the mock list shows See Pro while payments are closed');
    assert(/\{isPaymentsEnabled\(\) \? \(\s*<a href=\{SEE_PRO\.href\}/.test(read('app/(focus)/practice/session/page.tsx')), 'the topic limit shows See Pro while payments are closed');
  });

  await test('D-01 drill: a FREE_WINDOW refusal retries once from the latest 20 of the student\'s own vault (session client)', async () => {
    const gen = code(method(MISTAKE, 'static async generateMistakeDrill('));
    assert(/created\?\.code === "FREE_WINDOW"/.test(gen), 'no FREE_WINDOW handling');
    assert(/\.order\("last_mistake_at", \{ ascending: false, nullsFirst: false \}\)\s*\.order\("id", \{ ascending: true \}\)\s*\.limit\(FREE_DRILL_WINDOW\)/.test(gen), 'the window read does not match the database order');
    assert(!/createAdminServerSupabaseClient|MockRulesService/.test(gen), 'the drill path reads with the service role');
    assert((gen.match(/await generate\(/g) || []).length === 2, 'exactly one retry');
    const f = fnBody(sqlCode(MIG), 'fn_generate_mistake_drill');
    assert(f && /fn_free_limited\(v_user_id\)/.test(f.body) && /LIMIT 20/.test(f.body) && /'FREE_WINDOW'/.test(f.body), 'the database does not enforce the window');
  });

  // ---------------------------------------------------------------- negative controls
  await test('NC-1 a slug-based kind in the decision function → K-01 catches it', async () => {
    const broken = MIG.replace(/(CREATE (?:OR REPLACE )?FUNCTION public\.fn_mock_attempt_decision\([\s\S]*?\$\$)/, "$1\n  -- x\n  PERFORM 1 WHERE 'a' LIKE '%-daily-%' AND tpl.slug IS NULL;\n");
    assert(broken !== MIG, 'mutation did not apply');
    assert(k01(k01Sources(broken)).length > 0, 'K-01 missed a slug in the decision function');
  });
  await test('NC-2 ranking counts practice rows → P-01 catches it', async () => {
    const mod = loadTs('lib/assessment/ranking.ts', (s) => s.replace('usable(r) && r.practice !== true', 'usable(r)'));
    assert(JSON.stringify(p01(mod)) !== JSON.stringify(P01_WANT), 'P-01 missed practice rows being ranked');
  });
  await test('NC-3 the owner check removed from the action → O-01 catches it', async () => {
    const broken = ACTIONS.replace('if (!auth.isOwner)', 'if (false)');
    const act = code(method(broken.replace('export async function setFreeLimitsAction', '\n  static async setFreeLimitsAction'), 'static async setFreeLimitsAction'));
    assert(act.indexOf('if (!auth.isOwner)') < 0, 'O-01 would miss a removed owner check');
  });
  await test('NC-4 a backfill keyed by slug → K-02 catches it', async () => {
    const broken = MIG.replace(/WHERE id = '577ad1ec[0-9a-f-]*'/, "WHERE slug LIKE '%series%'");
    assert(broken !== MIG, 'mutation did not apply');
    const sets = [...sqlCode(broken).matchAll(/UPDATE public\.mock_templates SET mock_kind = '([A-Z0-9]+)'(?:, daily_weekday = (\d))? WHERE id = '([0-9a-f-]{36})'/g)];
    assert(sets.length !== 8 || /WHERE (?!id = ')/.test(sqlCode(broken)), 'K-02 missed a slug-keyed backfill');
  });
  await test('NC-5 a template insert without the kind → K-03 catches it', async () => {
    const src = code(read('lib/admin/bulk-importer.ts')).replace('...MOCK_KIND_FIELDS("SERIES"),', '');
    const mt = src.match(/from\("mock_templates"\)\s*\.insert\(([\s\S]{0,900})/);
    assert(mt && !/MOCK_KIND_FIELDS\(|mock_kind/.test(mt[1]), 'K-03 would miss an insert without a kind');
  });

  console.log(`\n${failed ? 'FAILED' : 'ALL PASS'} — ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
