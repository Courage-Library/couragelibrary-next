#!/usr/bin/env node
/**
 * ADMIN-QA-EXCLUDE (owner, 2026-12-03; migration 152) — offline gate, no network, no DB.
 *   AX-1 migration 152 (static): LF only; no transaction control; preflight on 151; exactly ONE function,
 *        fn_admin_user_counts(), LANGUAGE sql, STABLE, SECURITY DEFINER, SET search_path = public, pg_temp; returns exactly
 *        the six integer count columns (no id / e-mail column); REVOKE ALL FROM PUBLIC, anon, authenticated; the only
 *        GRANT is EXECUTE to service_role; no other DDL (tables, policies, ALTER, DROP)
 *   AX-2 rollback 152: a ROLLBACK-CHAIN line; drops exactly that function; no transaction control
 *   AX-3 SECDEF allow-list: the entry (class B-service, no client grant, search_path "public, pg_temp"); max total /
 *        B-service raised by exactly 1 over the PAY-1 B6 baseline (129 / 37) with the ADMIN-QA-EXCLUDE rule line;
 *        client_executable_callable / anon_or_public / A unchanged
 *   AX-4 wiring: ADMIN-QA-EXCLUDE in the CI offline list; ADMIN-QA-EXCLUDE-LIVE in the live db shard with a time cap
 *   AX-5 negative controls: each broken variant is caught
 * The app side (cards from the function only, no unfiltered count) is QA-FLAGS-IDENTITY QF-7.
 * Run: node scripts/test_admin_qa_exclude.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const raw = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const F = {
  mig: 'supabase/migrations/20261203000152_admin_qa_exclude_user_counts.sql',
  rb: 'docs/database/rollback/152_rollback.sql',
  allow: 'scripts/secdef/allowlist.json',
  wf: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, raw(v)]));
const sqlCode = (s) => s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
// statements outside dollar-quoted bodies (a DO block's BEGIN / END is not transaction control)
const topLevel = (s) => sqlCode(s).replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '$$$$');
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
const COLS = ['auth_total', 'auth_qa', 'auth_real', 'profiles_total', 'profiles_qa', 'profiles_real'];

function checkMigration(s = SRC) {
  const m = s.mig;
  assert(!m.includes('\r'), 'CRLF in migration 152');
  const c = sqlCode(m);
  assert(!/^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\b/im.test(topLevel(m)), 'transaction control in migration 152');
  assert(/filename = '20261119000151_pay1_b6_refunds\.sql' AND status = 'APPLIED'/.test(c), 'preflight on 151 missing');
  const fns = [...c.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([\w.]+)\s*\(([^)]*)\)/gi)].map((x) => `${x[1]}(${x[2].trim()})`);
  assert(JSON.stringify(fns) === JSON.stringify(['public.fn_admin_user_counts()']), `exactly one function fn_admin_user_counts() (got ${fns.join(', ')})`);
  const body = (c.match(/CREATE FUNCTION public\.fn_admin_user_counts\(\)([\s\S]*?)AS \$\$/) || [])[1] || '';
  for (const [re, what] of [[/\bLANGUAGE sql\b/, 'LANGUAGE sql'], [/\bSTABLE\b/, 'STABLE'], [/\bSECURITY DEFINER\b/, 'SECURITY DEFINER'], [/\bSET search_path = public, pg_temp\s*$/m, 'SET search_path = public, pg_temp']]) assert(re.test(body), `fn_admin_user_counts: ${what} missing`);
  const ret = (body.match(/RETURNS TABLE \(([\s\S]*?)\)\s*LANGUAGE/) || [])[1] || '';
  const cols = ret.split(',').map((x) => x.trim().split(/\s+/));
  assert(JSON.stringify(cols.map((x) => x[0])) === JSON.stringify(COLS) && cols.every((x) => x[1] === 'integer' && x.length === 2), `returns exactly ${COLS.join(', ')} as integer (got ${ret.replace(/\s+/g, ' ')})`);
  assert(/^REVOKE ALL ON FUNCTION public\.fn_admin_user_counts\(\) FROM PUBLIC, anon, authenticated;$/m.test(c), 'REVOKE ALL FROM PUBLIC, anon, authenticated missing');
  const grants = [...c.matchAll(/^\s*GRANT\b[^;]*;/gim)].map((x) => x[0].trim());
  assert(JSON.stringify(grants) === JSON.stringify(['GRANT EXECUTE ON FUNCTION public.fn_admin_user_counts() TO service_role;']), `the only GRANT must be EXECUTE to service_role (got ${grants.join(' | ')})`);
  const ddl = c.match(/^\s*(CREATE\s+(TABLE|POLICY|VIEW|TRIGGER|INDEX)|ALTER\s|DROP\s|DELETE\s|UPDATE\s|INSERT\s)/gim);
  assert(!ddl, `other DDL / writes in migration 152: ${(ddl || []).join(', ')}`);
  return 'one SECDEF function, counts only, service_role only, no other DDL';
}

function checkRollback(s = SRC) {
  const r = s.rb;
  assert(/^-- ROLLBACK-CHAIN: run first: (none|[\w.,_ ]+)$/m.test(r), 'ROLLBACK-CHAIN line missing');
  const c = sqlCode(r).trim();
  assert(!/^\s*(BEGIN|COMMIT|ROLLBACK)\b/im.test(c), 'transaction control in rollback 152');
  assert(c === 'DROP FUNCTION public.fn_admin_user_counts();', `rollback 152 must drop exactly fn_admin_user_counts() (got ${c.replace(/\s+/g, ' ').slice(0, 200)})`);
  return 'drops exactly fn_admin_user_counts()';
}

function checkAllowlist(s = SRC) {
  const a = JSON.parse(s.allow);
  const e = a.functions['fn_admin_user_counts()'];
  assert(e && e.class === 'B-service' && Array.isArray(e.client) && e.client.length === 0 && e.search_path === 'public, pg_temp', `allow-list entry wrong: ${JSON.stringify(e)}`);
  // the max as left by 152 (PAY-1 B6 baseline + exactly 1 total / B-service), plus each LATER reviewed raise — every one
  // needs its own rule line (DISPATCH-160-RED: a fixed 130 broke on migration 160's reviewed entries)
  const want = { total: 130, client_executable_callable: 62, anon_or_public: 10, A: 62, 'B-service': 38 };
  const LATER = [[/^MOCK-SAFETY-1 \(migration 160, owner GO 2026-12-06\): max total raised by exactly 5, B-service by 4 /, { total: 5, 'B-service': 4 }],
    // QUESTION-SUBTOPIC-MAP (164): fn_question_subtopic_apply, a reviewed service-role-only writer
    [/^QUESTION-SUBTOPIC-MAP \(migration 164, owner Step 0 decisions 2026-12-09\): max total raised by exactly 1 and B-service by 1 for fn_question_subtopic_apply /, { total: 1, 'B-service': 1 }],
    // SECURITY-HARDENING (167): fn_qa_fixture_purge_questions, a reviewed service-role-only QA fixture purge
    [/^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /, { total: 1, 'B-service': 1 }],
    // RBAC-FIX (178): 6 reviewed client entrypoints (authenticated, auth.uid() only) + 1 service-role read
    [/^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /, { total: 7, client_executable_callable: 6, A: 6, 'B-service': 1 }],
    // RBAC-FIX (179): +5 class A (fn_is_team + 4 *_self); 4 two-argument helpers A → B-service (G6); fn_has_permission anon
    [/^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /, { total: 5, client_executable_callable: 1, anon_or_public: 1, A: 1, 'B-service': 4 }],
    // RBAC-RB (180): 2 reviewed Owner-only client reads (fn_team_overview, fn_team_find_account)
    [/^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /, { total: 2, client_executable_callable: 2, A: 2 }],
    // PRIVACY-1 (181): +3 class A (request / restore / status, authenticated only) and +1 B-service (the erase job)
    [/^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /, { total: 4, client_executable_callable: 3, A: 3, 'B-service': 1 }],
    // PAY-1 P1 (182): +1 class A authenticated (fn_pro_quote), +1 B-trigger, +1 B-service while both order signatures are listed
    [/^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /, { total: 3, client_executable_callable: 1, A: 1, 'B-service': 1 }],
    // PAY-1 P1 apply (182 applied): the 4-argument order entry removed → −1 total / B-service
    [/^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /, { total: -1, 'B-service': -1 }],
    // ONBOARD-1 Phase C (183): fn_save_study_plan, one reviewed client entrypoint (authenticated, auth.uid() only)
    [/^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /, { total: 1, client_executable_callable: 1, A: 1 }],
    // OTP-ATTEMPT-LIMIT (186): fn_otp_attempt, service_role only (the e-mail code try counter)
    [/^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /, { total: 1, 'B-service': 1 }],
    // SIGNED-IN-DEVICES (189): fn_my_sessions + fn_sign_out_session, two reviewed client entrypoints (authenticated, auth.uid() only)
    [/^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /, { total: 2, client_executable_callable: 2, A: 2 }],
    // MOCK-RULES 2a (193): fn_set_free_limits_enabled, the owner-only Free limits switch (authenticated, fn_is_owner() only)
    [/^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /, { total: 1, client_executable_callable: 1, A: 1 }],
    // TOPIC-MASTERY-1 (197): fn_topic_status, the signed-in student's own per-topic status (authenticated, read-only)
    [/^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /, { total: 1, client_executable_callable: 1, A: 1 }]];
  for (const [re, d] of LATER) {
    assert(a.rules.some((r) => re.test(r)), `a later raise's rule line is missing: ${re.source.slice(1, 40)}`);
    for (const [k, n] of Object.entries(d)) want[k] += n;
  }
  const bad = Object.entries(want).filter(([k, v]) => a.max[k] !== v).map(([k, v]) => `${k} ${a.max[k]} ≠ ${v}`);
  assert(bad.length === 0, `max must be the 152 state + the documented later raises exactly: ${bad.join(', ')}`);
  assert(a.rules.some((r) => /^ADMIN-QA-EXCLUDE \(migration 152, owner decision \(a\), 2026-12-03\): max total raised by exactly 1 and B-service by 1 for fn_admin_user_counts/.test(r)), 'the ADMIN-QA-EXCLUDE rule line is missing');
  return `B-service, no client grant; max = 152 state (130 / B-service 38) + ${LATER.length} later raise(s) → total ${a.max.total} / B-service ${a.max['B-service']}`;
}

function checkWiring(s = SRC) {
  const off = s.wf.match(/^\s*q ADMIN-QA-EXCLUDE node scripts\/test_admin_qa_exclude\.cjs \|\| fail=1$/m);
  assert(off, 'ADMIN-QA-EXCLUDE is not in the CI offline list');
  // CI-LEAN-2: the db object group runs as two sequential shards (db, then dbtail) — the gate sits in one of them
  const dbShard = [...s.wf.matchAll(/if: matrix\.shard == 'db(?:tail)?'[\s\S]*?(?=\n      - name: )/g)].map((m) => m[0]).join('\n');
  assert(/"\$Q ADMIN-QA-EXCLUDE-LIVE -- node scripts\/live\/test_admin_qa_exclude\.cjs"/.test(dbShard), 'ADMIN-QA-EXCLUDE-LIVE is not in a live db shard (db / dbtail)');
  const cap = JSON.parse(s.caps);
  const entry = (cap.gates || cap)['ADMIN-QA-EXCLUDE-LIVE'];
  assert(entry && Number.isInteger(entry.cap) && entry.cap > 0, 'no time cap for ADMIN-QA-EXCLUDE-LIVE');
  return 'offline list + live db shard + time cap';
}

test('AX-1 migration 152: one SECURITY DEFINER count function, search_path public, pg_temp, service_role only', () => checkMigration());
test('AX-2 rollback 152 drops exactly the function', () => checkRollback());
test('AX-3 SECDEF allow-list: reviewed entry, max raised by exactly 1 (total / B-service)', () => checkAllowlist());
test('AX-4 wiring: offline list, live db shard, time cap', () => checkWiring());
test('AX-5 negative controls: each broken variant is caught', () => {
  const mut = (k, a, b) => {
    assert(SRC[k].includes(a), `mutation anchor missing: ${k}: ${a.slice(0, 60)}`);
    return { ...SRC, [k]: SRC[k].replace(a, b) };
  };
  const cases = [
    ['anon can execute', () => checkMigration(mut('mig', 'TO service_role;', 'TO service_role;\nGRANT EXECUTE ON FUNCTION public.fn_admin_user_counts() TO anon;'))],
    ['authenticated not revoked', () => checkMigration(mut('mig', 'FROM PUBLIC, anon, authenticated;', 'FROM PUBLIC, anon;'))],
    ['search_path unpinned', () => checkMigration(mut('mig', 'SET search_path = public, pg_temp\n', ''))],
    ['not SECURITY DEFINER', () => checkMigration(mut('mig', 'SECURITY DEFINER\n', ''))],
    ['an e-mail column returned', () => checkMigration(mut('mig', '    profiles_real  integer\n', '    profiles_real  integer,\n    sample_email   text\n'))],
    ['transaction control', () => checkMigration({ ...SRC, mig: SRC.mig + '\nCOMMIT;\n' })],
    ['a second function', () => checkMigration({ ...SRC, mig: SRC.mig + '\nCREATE FUNCTION public.fn_x() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\n' })],
    ['extra DDL', () => checkMigration({ ...SRC, mig: SRC.mig + '\nALTER TABLE public.user_profiles ADD COLUMN x int;\n' })],
    ['rollback drops something else too', () => checkRollback({ ...SRC, rb: SRC.rb + 'DROP TABLE public.user_profiles;\n' })],
    ['rollback without chain line', () => checkRollback(mut('rb', '-- ROLLBACK-CHAIN: run first: none\n', ''))],
    ['allow-list max raised by one more', () => checkAllowlist(mut('allow', '"total": 163', '"total": 164'))],
    ['a later raise without its rule line', () => checkAllowlist(mut('allow', '"MOCK-SAFETY-1 (migration 160, owner GO 2026-12-06): max total raised', '"MOCK-SAFETY-1 (migration 160): max total raised'))],
    ['B-service raised beyond the documented raise', () => checkAllowlist(mut('allow', '"B-service": 51', '"B-service": 52'))],
    ['allow-list entry with a client grant', () => checkAllowlist(mut('allow', '"client": [],\n   "search_path": "public, pg_temp",\n   "reason": "ADMIN-QA-EXCLUDE (152)', '"client": ["authenticated"],\n   "search_path": "public, pg_temp",\n   "reason": "ADMIN-QA-EXCLUDE (152)'))],
    ['live gate not wired', () => checkWiring(mut('wf', '"$Q ADMIN-QA-EXCLUDE-LIVE -- node scripts/live/test_admin_qa_exclude.cjs"', '"$Q X -- node x.cjs"'))],
  ];
  const missed = [];
  for (const [name, fn] of cases) {
    try {
      fn();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(String(e.message))) missed.push(`${name}: ${e.message}`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} mutations caught`;
});

console.log(`\nADMIN-QA-EXCLUDE: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
