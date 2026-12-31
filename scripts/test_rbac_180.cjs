#!/usr/bin/env node
/**
 * RBAC-180 (migration 180, RBAC-RB — the Owner-only reads behind Settings › Team & roles) — OFFLINE, no database. Reads
 * the migration, its rollback, lib/admin/test-accounts.ts, the SECDEF allow-list and the live gate, and proves:
 *   O-1 exactly 2 functions (fn_team_overview(), fn_team_find_account(text)): SECURITY DEFINER, search_path ''; the FIRST
 *       statement of each is `IF NOT public.fn_is_owner() THEN RETURN … 'FORBIDDEN'` (anon / students / staff / admins
 *       get nothing); REVOKE from PUBLIC, anon, authenticated, service_role, then EXECUTE for authenticated ONLY
 *   O-2 additive only: no CREATE OR REPLACE, DROP, ALTER, CREATE TABLE / POLICY / TRIGGER, GRANT on a table, no
 *       INSERT / UPDATE / DELETE / TRUNCATE, no BEGIN / COMMIT; the preflight needs 179 APPLIED and refuses a re-run
 *   O-3 the overview never returns an e-mail: the only output keys about e-mail are email_masked / email_verified;
 *       email_masked is built by the mask CASE (2 chars + •••• + @domain, anything else ••••); the test-domain regex =
 *       TEST_ACCOUNT_DOMAINS (lib/admin/test-accounts.ts)
 *   O-4 find_account: stored addresses are compared by EQUALITY only (`lower(u.email) = v_email`; no LIKE / ILIKE /
 *       SIMILAR / regex / position on u.email); the input must be one whole address (no % or *); deleted accounts are
 *       not found; output keys only ok / code / reason / user_id; user_id only for OK and ALREADY_MEMBER; the reasons in
 *       order IS_OWNER, ALREADY_MEMBER, TEST_ACCOUNT, EMAIL_NOT_VERIFIED, BLOCKED, OK
 *   O-5 the rollback drops both functions (exact signatures), one ROLLBACK-CHAIN line, nothing else
 *   O-6 the SECDEF allow-list: the 2 entries (class A, client authenticated, search_path ""), the RBAC-RB 180 rule line,
 *       max total / client_executable_callable / A = the 179 values + 2, the rest unchanged; pending_migration = 180's
 *       file until 180 is applied (APPLIED_180 below flips in the apply change)
 *   O-7 the live gate RBAC-180-LIVE: safe-net first, rolled-back transactions (no COMMIT), --local / --pre, R-1..R-8, a
 *       negative control for every refused caller (anon, service_role, student, user_metadata admin, app_metadata admin
 *       claim, Staff preset, Admin preset, the Owner at aal1); 184: aal2 tokens only through the AAL2 helper
 *       (scripts/live/_qa-aal2-session.cjs) + its after-run check; no direct auth.sessions / auth.mfa_factors insert;
 *       the real Owner is never impersonated (a stub Owner, --pre / --local only)
 * Every check has a negative control (a broken copy must fail).   Run: node scripts/test_rbac_180.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FILE = '20261220000180_team_overview_read.sql';
const APPLIED_180 = true; // 180 applied 23 Dec 2026 (the apply change removed the two pending_migration markers)
const SRC = Object.freeze({
  mig: read(`supabase/migrations/${FILE}`),
  rb: read('docs/database/rollback/180_rollback.sql'),
  dom: read('lib/admin/test-accounts.ts'),
  allow: read('scripts/secdef/allowlist.json'),
  live: read('scripts/live/test_rbac_180.cjs'),
});
const SIGS = ['fn_team_overview()', 'fn_team_find_account(p_email text)'];
const MAX_179 = { total: 149, client_executable_callable: 69, anon_or_public: 11, A: 69, C: 0, 'B-trigger': 18, 'B-service': 49, 'B-internal': 1 };

/** SQL without -- comments (string contents kept) */
const noComments = (s) => s.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
/** the body of CREATE FUNCTION public.<name>(...) … $$ … $$ */
function fnBody(sql, name) {
  const i = sql.indexOf(`CREATE FUNCTION public.${name}(`);
  if (i < 0) return null;
  const a = sql.indexOf('$$', i);
  const b = sql.indexOf('$$', a + 2);
  return a < 0 || b < 0 ? null : { head: sql.slice(i, a), body: sql.slice(a + 2, b) };
}

function o1(s) {
  const sql = noComments(s.mig);
  const bad = [];
  const creates = [...sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.(\w+)\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
  if (JSON.stringify(creates) !== JSON.stringify(SIGS)) bad.push(`functions ${creates.join(', ')}`);
  for (const n of ['fn_team_overview', 'fn_team_find_account']) {
    const f = fnBody(sql, n);
    if (!f) { bad.push(`${n} missing`); continue; }
    if (!/RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $/.test(f.head.trim() + ' ')) bad.push(`${n}: not SECURITY DEFINER / search_path '' / jsonb`);
    const bodyStart = /\bBEGIN\b/.exec(f.body); // the PL/pgSQL block start (regex, not a transaction)
    const first = bodyStart ? f.body.slice(bodyStart.index + 5).trim() : '';
    if (!/^IF NOT public\.fn_is_owner\(\) THEN\s+RETURN jsonb_build_object\('ok', false, 'code', 'FORBIDDEN'\);\s+END IF;/.test(first)) bad.push(`${n}: fn_is_owner() is not the first statement`);
    if ((f.body.match(/fn_is_owner\(\)/g) || []).length !== 1 || /auth\.jwt\(\)|app_metadata|user_metadata|p_user_id/.test(f.body)) bad.push(`${n}: identity other than fn_is_owner()`);
  }
  const rev = /REVOKE ALL ON FUNCTION public\.fn_team_overview\(\), public\.fn_team_find_account\(text\) FROM PUBLIC, anon, authenticated, service_role;/.test(sql);
  const grants = [...sql.matchAll(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+([^;]+?)\s+TO\s+([^;]+);/g)].map((m) => `${m[1].trim()} → ${m[2].trim()}`);
  if (!rev) bad.push('no REVOKE ALL first');
  if (grants.length !== 1 || grants[0] !== 'public.fn_team_overview(), public.fn_team_find_account(text) → authenticated') bad.push(`grants: ${grants.join(' | ')}`);
  if (sql.indexOf('REVOKE ALL ON FUNCTION') > sql.indexOf('GRANT EXECUTE')) bad.push('GRANT before REVOKE');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o2(s) {
  const sql = noComments(s.mig);
  const bad = [];
  for (const [rx, what] of [[/CREATE\s+OR\s+REPLACE/i, 'CREATE OR REPLACE'], [/\bDROP\b/i, 'DROP'], [/\bALTER\b/i, 'ALTER'], [/CREATE\s+(TABLE|POLICY|TRIGGER|INDEX|VIEW)/i, 'CREATE object'],
    [/\b(INSERT\s+INTO|UPDATE\s+\w|DELETE\s+FROM|TRUNCATE)\b/i, 'data write'], [/^\s*(BEGIN|COMMIT)\s*;/im, 'BEGIN / COMMIT'], [/GRANT\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\b/i, 'table grant'], [/\bSECURITY\s+INVOKER\b/i, 'INVOKER helper']]) {
    if (rx.test(sql)) bad.push(what);
  }
  const pre = sql.slice(sql.indexOf('DO $pre$'), sql.indexOf('$pre$;'));
  if (!/filename = '20261220000179_team_access_switch\.sql' AND status = 'APPLIED'/.test(pre)) bad.push('preflight does not need 179 APPLIED');
  if (!/to_regprocedure\('public\.fn_team_overview\(\)'\) IS NOT NULL OR to_regprocedure\('public\.fn_team_find_account\(text\)'\) IS NOT NULL THEN\s+RAISE EXCEPTION 'RBAC_180_PREFLIGHT/.test(pre)) bad.push('preflight does not refuse a re-run');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o3(s) {
  const sql = noComments(s.mig);
  const f = fnBody(sql, 'fn_team_overview');
  if (!f) return { ok: false, detail: 'no overview' };
  const bad = [];
  const keys = [...f.body.matchAll(/'([a-z_]+)',\s/g)].map((m) => m[1]).filter((k) => /mail/.test(k));
  if (JSON.stringify([...new Set(keys)].sort()) !== '["email_masked","email_verified"]') bad.push(`e-mail keys ${[...new Set(keys)].join(',')}`);
  // every use of the address (x.e) sits in the mask CASE or the test-domain regex
  const uses = (f.body.match(/\bx\.e\b/g) || []).length;
  const mask = /'email_masked', CASE WHEN x\.e ~ '\^\[\^@\[:space:\]\]\+@\[\^@\[:space:\]\]\+\$'\s+THEN left\(split_part\(x\.e, '@', 1\), 2\) \|\| repeat\(chr\(8226\), 4\) \|\| '@' \|\| split_part\(x\.e, '@', 2\)\s+ELSE repeat\(chr\(8226\), 4\) END,/.test(f.body);
  if (!mask) bad.push('email_masked is not the mask CASE');
  if (uses !== 4) bad.push(`the address is used ${uses}× (want 3 in the mask + 1 test-domain check)`);
  const raw = (f.body.match(/\bu\.email\b/g) || []).length;
  if (raw !== 1 || !/lower\(btrim\(COALESCE\(u\.email, ''\)\)\) AS e,/.test(f.body)) bad.push(`the stored address is read ${raw}× (want once, as e)`);
  if (/'e',|'email',|\bto_jsonb\(|row_to_json|\bu\.\*|\bx\.\*/.test(f.body)) bad.push('a raw address or row is returned');
  // test domains = lib/admin/test-accounts.ts
  const doms = [...s.dom.matchAll(/"@([a-z0-9.-]+)"/g)].map((m) => m[1].replace(/\./g, '\\.'));
  const rx = `@(${doms.join('|')})$`;
  const both = [f.body, (fnBody(sql, 'fn_team_find_account') || {}).body || ''];
  if (doms.length !== 3 || !both.every((b) => b.includes(`'${rx}'`))) bad.push(`test-domain regex ≠ TEST_ACCOUNT_DOMAINS (${rx})`);
  if (!/LIMIT 500/.test(f.body)) bad.push('no 500-account cap');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o4(s) {
  const sql = noComments(s.mig);
  const f = fnBody(sql, 'fn_team_find_account');
  if (!f) return { ok: false, detail: 'no find_account' };
  const b = f.body;
  const bad = [];
  const uses = [...b.matchAll(/[^;\n]*\bu\.email\b[^;\n]*/g)].map((m) => m[0]);
  if (uses.length !== 2 || !uses.every((l) => /lower\(u\.email\) = v_email AND u\.deleted_at IS NULL/.test(l))) bad.push(`stored address compared otherwise: ${uses.map((x) => x.trim()).join(' | ')}`);
  if (/\b(I?LIKE|SIMILAR\s+TO|position|strpos|starts_with)\b|u\.email\s*~|~\*/i.test(b)) bad.push('a pattern operator');
  if (!/v_email !~ '\^\[\^@\[:space:\]%\*\]\+@\[\^@\[:space:\]%\*\]\+\\\.\[\^@\[:space:\]%\*\]\+\$'/.test(b) || !/length\(v_email\) NOT BETWEEN 3 AND 254/.test(b)) bad.push('the input is not checked as one whole address');
  const outKeys = new Set([...b.matchAll(/jsonb_build_object\(([^;]*)\)/g)].flatMap((m) => [...m[1].matchAll(/'([a-z_]+)',/g)].map((x) => x[1])));
  if (JSON.stringify([...outKeys].sort()) !== '["code","ok","reason","user_id"]') bad.push(`output keys ${[...outKeys].join(',')}`);
  const rets = [...b.matchAll(/'reason', '([A-Z_]+)', 'user_id', (NULL|v_u\.id)/g)].map((m) => [m[1], m[2]]);
  const want = [['NOT_FOUND', 'NULL'], ['IS_OWNER', 'NULL'], ['ALREADY_MEMBER', 'v_u.id'], ['TEST_ACCOUNT', 'NULL'], ['EMAIL_NOT_VERIFIED', 'NULL'], ['BLOCKED', 'NULL'], ['OK', 'v_u.id']];
  if (JSON.stringify(rets) !== JSON.stringify(want)) bad.push(`reasons ${JSON.stringify(rets)}`);
  if (!/IF v_n <> 1 THEN/.test(b)) bad.push('more than one match is not NOT_FOUND');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o5(s) {
  const lines = noComments(s.rb).split('\n').map((l) => l.trim()).filter(Boolean);
  const chain = (s.rb.match(/^-- ROLLBACK-CHAIN: .*$/gm) || []);
  const want = ['DROP FUNCTION IF EXISTS public.fn_team_find_account(text);', 'DROP FUNCTION IF EXISTS public.fn_team_overview();'];
  const ok = JSON.stringify(lines) === JSON.stringify(want) && chain.length === 1 && chain[0] === '-- ROLLBACK-CHAIN: run first: none' && /^-- Rollback for 20261220000180_team_overview_read\.sql/.test(s.rb);
  return { ok, detail: JSON.stringify({ lines, chain }) };
}

function o6(s) {
  let a;
  try { a = JSON.parse(s.allow); } catch (e) { return { ok: false, detail: 'allow-list is not JSON' }; }
  const bad = [];
  for (const sig of SIGS) {
    const e = a.functions[sig];
    if (!e || e.class !== 'A' || JSON.stringify(e.client) !== '["authenticated"]' || e.search_path !== '""' || !/^RBAC-RB 180: /.test(e.reason || '')) bad.push(`${sig}: entry`);
    else if (APPLIED_180 ? 'pending_migration' in e : e.pending_migration !== FILE) bad.push(`${sig}: pending_migration ${e.pending_migration}`);
  }
  const rule = a.rules.filter((r) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(r));
  if (rule.length !== 1) bad.push('no RBAC-RB 180 rule line');
  // + the LATER reviewed raise PRIVACY-1 181 (+4 total / +3 client / +3 A / +1 B-service), with its rule line
  const r181 = a.rules.some((r) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(r)) ? 1 : 0;
  // + the LATER reviewed raise PAY-1 P1 182 (owner change B, 21 Dec 2026): +3 total, +1 client / A (fn_pro_quote), +1 B-trigger,
  // +1 B-service while both order signatures are listed, with its rule line
  const p1 = a.rules.some((r) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(r)) ? 1 : 0;
  const p1a = a.rules.some((r) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(r)) ? 1 : 0; // PAY-1 P1 apply: −1 total / B-service
  const r183 = a.rules.some((r) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(r)) ? 1 : 0; // ONBOARD-1 Phase C 183: +1 total / client / A
  const r186 = a.rules.some((r) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(r)) ? 1 : 0; // OTP-ATTEMPT-LIMIT 186: +1 total / B-service
  const r189 = a.rules.some((r) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(r)) ? 2 : 0; // SIGNED-IN-DEVICES 189: +2 total / client / A
  const r193 = a.rules.some((r) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(r)) ? 1 : 0; // MOCK-RULES 2a 193: +1 total / client / A (fn_set_free_limits_enabled)
  const r197 = a.rules.some((r) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(r)) ? 1 : 0; // TOPIC-MASTERY-1 197: +1 total / client / A (fn_topic_status)
  const want = { ...MAX_179, total: MAX_179.total + 2 + 4 * r181 + 3 * p1 - p1a + r183 + r186 + r189 + r193 + r197, client_executable_callable: MAX_179.client_executable_callable + 2 + 3 * r181 + p1 + r183 + r189 + r193 + r197, A: MAX_179.A + 2 + 3 * r181 + p1 + r183 + r189 + r193 + r197, 'B-trigger': MAX_179['B-trigger'] + p1, 'B-service': MAX_179['B-service'] + r181 + p1 - p1a + r186 };
  if (JSON.stringify(a.max) !== JSON.stringify(want)) bad.push(`max ${JSON.stringify(a.max)}`);
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o7(s) {
  const l = s.live;
  const bad = [];
  if (!/^#!\/usr\/bin\/env node\nrequire\('\.\.\/db\/safe-net\.cjs'\);/.test(l)) bad.push('safe-net is not first');
  if (!/withLiveTransaction/.test(l) || /\bCOMMIT\b/.test(l)) bad.push('not every block is a rolled-back transaction');
  if (!/require\(path\.join\(ROOT, 'scripts\/live\/_qa-aal2-session\.cjs'\)\)/.test(l) || !/aal2T\.claims\(c, \{ sub: uid \}\)/.test(l)
    || !/AAL2\.snapshot\(c\)/.test(l) || !/AAL2\.afterRun\(c, aal2Before, aal2T/.test(l)) bad.push('aal2 tokens not through the AAL2 helper + after-run check');
  if (/insert\s+into\s+auth\.(sessions|mfa_factors)/i.test(l)) bad.push('a direct auth.sessions / auth.mfa_factors insert');
  if (!/if \(!FULL\) throw new Error\('a stub Owner needs --pre or --local'\)/.test(l) || /ownerId = async \(\) => \(await one\(/.test(l)) bad.push('the real Owner is used as a caller');
  for (const n of ['R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'R-6', 'R-7', 'R-8']) if (!l.includes(`chk('${n} `) && !l.includes(`chk(\`${n} `)) bad.push(`no ${n}`);
  for (const who of ['anon', 'service_role', 'student', 'user_metadata admin', 'app_metadata admin', 'Staff preset', 'Admin preset', 'Owner at aal1']) if (!l.includes(`'${who}'`)) bad.push(`no negative control: ${who}`);
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

let ok = true;
const check = (name, r) => {
  if (!r.ok) ok = false;
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name}${r.ok ? '' : ` — ${r.detail}`}`);
};
const nc = (name, r) => {
  if (r.ok) ok = false;
  console.log(`${r.ok ? 'FAIL' : 'PASS'} NC ${name}${r.ok ? ' — the broken copy passed' : ''}`);
};
const brk = (k, from, to) => {
  if (!SRC[k].includes(from)) throw new Error(`negative control anchor missing in ${k}: ${from.slice(0, 80)}`);
  return { ...SRC, [k]: SRC[k].replace(from, to) };
};

check('O-1 two SECURITY DEFINER functions, search_path \'\', fn_is_owner() first, EXECUTE authenticated only', o1(SRC));
check('O-2 additive only; preflight needs 179 and refuses a re-run', o2(SRC));
check('O-3 the overview returns masked e-mails only; test domains = lib/admin/test-accounts.ts', o3(SRC));
check('O-4 find_account: equality only, whole-address input, reason + user_id only', o4(SRC));
check('O-5 the rollback drops both functions; one ROLLBACK-CHAIN line', o5(SRC));
check('O-6 the SECDEF allow-list: 2 entries, rule line, max = 179 + 2', o6(SRC));
check('O-7 the live gate RBAC-180-LIVE: safe-net, rolled back, R-1..R-8, every refused caller', o7(SRC));

nc('N-1a the Owner check is not first', o1(brk('mig', "    IF NOT public.fn_is_owner() THEN\n        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');\n    END IF;\n\n    SELECT COALESCE", "    SELECT 1;\n    IF NOT public.fn_is_owner() THEN\n        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');\n    END IF;\n\n    SELECT COALESCE")));
nc('N-1b anon EXECUTE', o1(brk('mig', 'public.fn_team_find_account(text) TO authenticated;', 'public.fn_team_find_account(text) TO authenticated, anon;')));
nc('N-1c INVOKER instead of DEFINER', o1(brk('mig', 'RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = \'\' AS $$\nDECLARE\n    v_email', 'RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = \'\' AS $$\nDECLARE\n    v_email')));
nc('N-1d search_path public', o1(brk('mig', "RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$\nDECLARE\n    v_catalog", "RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$\nDECLARE\n    v_catalog")));
nc('N-1e a caller-supplied identity', o1(brk('mig', 'v_n     integer;', 'v_n     integer;\n    v_x     text := auth.jwt() ->> \'sub\';')));
nc('N-1f no REVOKE', o1(brk('mig', 'REVOKE ALL ON FUNCTION public.fn_team_overview(), public.fn_team_find_account(text) FROM PUBLIC, anon, authenticated, service_role;', '')));
nc('N-1g a third function', o1(brk('mig', '-- ------------------------------------------------------------------ 3. grants', 'CREATE FUNCTION public.fn_x() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\n-- ------------------------------------------------------------------ 3. grants')));
nc('N-2a CREATE OR REPLACE an existing function', o2(brk('mig', 'COMMENT ON FUNCTION public.fn_team_overview()', 'CREATE OR REPLACE FUNCTION public.fn_is_owner() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;\nCOMMENT ON FUNCTION public.fn_team_overview()')));
nc('N-2b a data write', o2(brk('mig', 'COMMENT ON FUNCTION public.fn_team_overview()', 'DELETE FROM public.team_members;\nCOMMENT ON FUNCTION public.fn_team_overview()')));
nc('N-2c a table grant', o2(brk('mig', 'COMMENT ON FUNCTION public.fn_team_overview()', 'GRANT SELECT ON public.team_members TO authenticated;\nCOMMENT ON FUNCTION public.fn_team_overview()')));
nc('N-2d preflight without 179', o2(brk('mig', "filename = '20261220000179_team_access_switch.sql'", "filename = '20261220000178_team_access_model.sql'")));
nc('N-2e BEGIN / COMMIT', o2(brk('mig', 'DO $pre$', '-- a transaction around the migration (the runner owns it)\nBEGIN;\nDO $pre$')));
nc('N-3a the full address returned', o3(brk('mig', "'email_verified', x.email_verified,", "'email_verified', x.email_verified, 'email', x.e,")));
nc('N-3b the mask keeps the whole local part', o3(brk('mig', "THEN left(split_part(x.e, '@', 1), 2) ||", "THEN split_part(x.e, '@', 1) ||")));
nc('N-3f the whole row returned', o3(brk('mig', "'role_ids', COALESCE(", "'raw', to_jsonb(x), 'role_ids', COALESCE(")));
nc('N-3c the mask falls back to the address', o3(brk('mig', 'ELSE repeat(chr(8226), 4) END,', 'ELSE x.e END,')));
nc('N-3d a test domain missing', o3(brk('mig', "'test_account', x.e ~ '@(courage-library\\.test|example\\.test|couragelibrary\\.internal)$'", "'test_account', x.e ~ '@(courage-library\\.test|example\\.test)$'")));
nc('N-3e the test domains in code changed', o3(brk('dom', '"@couragelibrary.internal"', '"@couragelibrary.qa"')));
nc('N-4a a partial (LIKE) lookup', o4(brk('mig', 'SELECT count(*) INTO v_n FROM auth.users u WHERE lower(u.email) = v_email AND u.deleted_at IS NULL;', "SELECT count(*) INTO v_n FROM auth.users u WHERE lower(u.email) LIKE v_email || '%' AND u.deleted_at IS NULL;")));
nc('N-4b deleted accounts found', o4(brk('mig', 'FROM auth.users u WHERE lower(u.email) = v_email AND u.deleted_at IS NULL;\n\n    IF EXISTS', 'FROM auth.users u WHERE lower(u.email) = v_email;\n\n    IF EXISTS')));
nc('N-4c a wildcard accepted in the input', o4(brk('mig', "v_email !~ '^[^@[:space:]%*]+@[^@[:space:]%*]+\\.[^@[:space:]%*]+$'", "v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'")));
nc('N-4d an id for a test account', o4(brk('mig', "'reason', 'TEST_ACCOUNT', 'user_id', NULL", "'reason', 'TEST_ACCOUNT', 'user_id', v_u.id")));
nc('N-4e more returned than reason + id', o4(brk('mig', "'reason', 'OK', 'user_id', v_u.id)", "'reason', 'OK', 'user_id', v_u.id, 'verified_at', v_u.email_confirmed_at)")));
nc('N-4f test accounts before members (an already-member QA account refused)', o4(brk('mig', "    IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.user_id = v_u.id) THEN\n        RETURN jsonb_build_object('ok', true, 'reason', 'ALREADY_MEMBER', 'user_id', v_u.id);\n    END IF;\n    IF v_email ~ '@(courage-library\\.test|example\\.test|couragelibrary\\.internal)$' THEN\n        RETURN jsonb_build_object('ok', true, 'reason', 'TEST_ACCOUNT', 'user_id', NULL);\n    END IF;", "    IF v_email ~ '@(courage-library\\.test|example\\.test|couragelibrary\\.internal)$' THEN\n        RETURN jsonb_build_object('ok', true, 'reason', 'TEST_ACCOUNT', 'user_id', NULL);\n    END IF;\n    IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.user_id = v_u.id) THEN\n        RETURN jsonb_build_object('ok', true, 'reason', 'ALREADY_MEMBER', 'user_id', v_u.id);\n    END IF;")));
nc('N-5a the rollback keeps a function', o5(brk('rb', 'DROP FUNCTION IF EXISTS public.fn_team_overview();\n', '')));
nc('N-5b no chain line', o5(brk('rb', '-- ROLLBACK-CHAIN: run first: none\n', '')));
nc('N-6a a pending marker left behind after apply', o6({ ...SRC, allow: SRC.allow.replace(/("fn_team_overview\(\)": \{\n)/, '$1   "pending_migration": "20261220000180_team_overview_read.sql",\n') }));
nc('N-6b max raised by 3', o6(brk('allow', '"total": 163', '"total": 164')));
nc('N-6c anon client', o6({ ...SRC, allow: SRC.allow.replace(/("fn_team_overview\(\)": \{\n\s+"class": "A",\n\s+"client": \[\n\s+"authenticated")/, '$1,\n    "anon"') }));
nc('N-7a the live gate without safe-net first', o7(brk('live', "require('../db/safe-net.cjs');", "require('pg');")));
nc('N-7b the live gate lacks a refused caller', o7(brk('live', "'Admin preset'", "'Admin'")));
nc('N-7c the live gate forges aal2 claims without the helper', o7(brk('live', "(await aal2T.claims(c, { sub: uid })).session_id", "'none'")));
nc('N-7d the live gate skips the after-run check', o7(brk('live', 'AAL2.afterRun(c, aal2Before, aal2T', 'Promise.resolve(null, aal2Before, aal2T')));
nc('N-7e the live gate writes a factor itself', o7(brk('live', 'if (cur) await q(`delete', 'await q(`insert into auth.' + 'mfa_factors (id) values (gen_random_uuid())`); if (cur) await q(`delete')));
nc('N-7f the live gate acts as the real Owner', o7(brk('live', "if (!FULL) throw new Error('a stub Owner needs --pre or --local');", "")));
nc('N-7f2 the live gate reads the real Owner as its caller', o7(brk('live', 'const ownerId = async () => {', 'const ownerId = async () => (await one(`select user_id::text u from public.team_owner`)).u;\n  const stubOwner = async () => {')));
nc('N-7g the live gate commits', o7(brk('live', 'if (cur) await q(`delete', "await c.query('COMMIT'); if (cur) await q(`delete")));

console.log(`RBAC-180: ${ok ? 'ALL PASS' : 'FAILED'}`);
process.exit(ok ? 0 : 1);
