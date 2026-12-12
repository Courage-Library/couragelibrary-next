#!/usr/bin/env node
/**
 * QA-NULL-TIER-170 (CI-SPEED-1, owner decision 2026-12-13) — offline gate for the DRAFT migration 170
 * QA-FIXTURE-NULL-TIER and the PAY1-B6-LIVE B-4 rewrite that uses it. No network, no DB.
 *   R-1 draft: CREATE OR REPLACE public.fn_test_attempt_access_tier() only (+ the 151 REVOKE); INVOKER, search_path '';
 *       on INSERT the tier is left NULL ONLY when BOTH the switch app.qa_fixture_null_tier = 'on' AND the mock is a QA
 *       fixture (template on the QA exam 'qa-syllabus-test' + template slug 'qa-fixture-run-%'); the switch is tested
 *       FIRST and the QA lookup only inside it (nested IF); everything else = the 151 line byte-exactly; UPDATE unchanged;
 *       no BEGIN / COMMIT; still a draft (not in supabase/migrations until the release)
 *   R-2 rollback draft: ROLLBACK-CHAIN line; the function body = 151's byte-exactly
 *   R-3 PAY1-B6-LIVE: no DDL on a public table any more (no ALTER TABLE / DISABLE TRIGGER); the switch is SET LOCAL 'on'
 *       for one insert and set back to 'off'; without 170 B-4 FAILS (no fallback); N-1, N-1b, N-2, N-3 present; --pre170
 *       refuses once 170 is applied
 *   R-4 no app path names the switch: every set_config in supabase/migrations takes a fixed name other than it; no file
 *       under app / lib / services / components names it
 *   R-5 negative controls: each mutation below is caught
 * Run: node scripts/test_qa_null_tier_170.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
// released 2026-12-13 (owner "go"): the draft moved into supabase/migrations, the rollback into docs/database/rollback
const DRAFT = 'supabase/migrations/20261213000170_qa_fixture_null_tier.sql';
const RB = 'docs/database/rollback/170_rollback.sql';
const M151 = 'supabase/migrations/20261119000151_pay1_b6_refunds.sql';
const LIVE = 'scripts/live/test_pay1_b6.cjs';
const SWITCH = 'app.qa_fixture_null_tier';

let passed = 0;
let failed = 0;
const out = [];
const test = (name, fn) => {
  try { const info = fn(); passed++; out.push(`  PASS  ${name}${info ? ' — ' + info : ''}`); }
  catch (e) { failed++; out.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 700)}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
class SetupError extends Error {}
// a mutation whose anchor is missing is a SETUP error, never a "fired" control
const swap = (s, a, b) => { if (s.split(a).length !== 2) throw new SetupError(`anchor not found once: ${a.slice(0, 70)}`); return s.replace(a, b); };
const fires = (fn) => { try { fn(); return false; } catch (e) { if (e instanceof SetupError) throw e; return true; } };
const strip = (s) => s.replace(/--[^\n]*/g, '');
const body = (s) => {
  const i = s.search(/CREATE (OR REPLACE )?FUNCTION public\.fn_test_attempt_access_tier\(\)/);
  assert(i >= 0, 'fn_test_attempt_access_tier not defined');
  const a = s.indexOf('AS $$', i);
  const b = s.indexOf('$$;', a);
  assert(a > i && b > a, 'function body not delimited');
  return s.slice(a, b + 3);
};
const LINE_151 = "NEW.access_tier := CASE WHEN NEW.mock_test_id IS NULL THEN NULL ELSE public.fn_access_tier('MOCK_TEST', NEW.mock_test_id::text) END;";

function checkDraft(s) {
  const c = strip(s);
  assert(!/\b(BEGIN|COMMIT|ROLLBACK)\s*;/i.test(c), 'transaction control in the draft');
  const stmts = c.split(/\$\$;/)[1];
  assert(/^\s*REVOKE ALL ON FUNCTION public\.fn_test_attempt_access_tier\(\) FROM PUBLIC, anon, authenticated;\s*$/.test(stmts || ''), 'only the 151 REVOKE may follow the function');
  assert((c.match(/CREATE OR REPLACE FUNCTION/g) || []).length === 1 && /CREATE OR REPLACE FUNCTION public\.fn_test_attempt_access_tier\(\)\s+RETURNS trigger\s+LANGUAGE plpgsql\s+SET search_path = ''\s+AS \$\$/.test(c), 'signature / INVOKER / search_path');
  assert(!/SECURITY DEFINER/i.test(c), 'SECURITY DEFINER added');
  // outside the function body (TG_OP = 'INSERT' inside it is not a statement)
  assert(!/\b(ALTER|DROP|GRANT|CREATE TRIGGER|CREATE TABLE|UPDATE|DELETE|INSERT)\b/i.test(c.replace(strip(body(s)), '').replace(/REVOKE ALL[^\n]*/, '')), 'a statement other than the function');
  const b = strip(body(s));
  const sw = b.indexOf(`pg_catalog.current_setting('${SWITCH}', true) IS NOT DISTINCT FROM 'on' THEN`);
  const ex = b.indexOf('IF EXISTS (');
  assert(sw > 0 && /IF NEW\.mock_test_id IS NOT NULL\s+AND pg_catalog\.current_setting/.test(b), 'condition 1: the switch test');
  assert(ex > sw, 'the QA lookup must run only inside the switch test (nested IF, after it)');
  const exists = b.slice(ex, b.indexOf(') THEN', ex));
  assert(/JOIN public\.mock_templates t ON t\.id = m\.template_id/.test(exists) && /JOIN public\.exams e ON e\.id = t\.exam_id/.test(exists)
    && /WHERE m\.id = NEW\.mock_test_id/.test(exists), 'condition 2: the mock → template → exam join');
  assert(/AND e\.slug = 'qa-syllabus-test'/.test(exists), 'condition 2: the QA exam (qa-syllabus-test)');
  assert(/AND t\.slug LIKE 'qa-fixture-run-%'/.test(exists), 'condition 2: the QA fixture template prefix');
  assert(/\) THEN\s+NEW\.access_tier := NULL;\s+RETURN NEW;\s+END IF;\s+END IF;/.test(b.slice(ex)), 'NULL only inside both conditions');
  assert(b.split(LINE_151).length === 2 && b.indexOf(LINE_151) > b.indexOf('END IF;\n        END IF;'), 'everything else: the 151 line byte-exactly, after both conditions');
  assert(/ELSE\s+NEW\.access_tier := OLD\.access_tier;/.test(b), 'UPDATE: the recorded tier is never rewritten');
  return true;
}
function checkRollback(s, m151) {
  assert(/^-- ROLLBACK-CHAIN: run first: none$/m.test(s), 'ROLLBACK-CHAIN line');
  assert(!/\b(BEGIN|COMMIT)\s*;/i.test(strip(s)), 'transaction control in the rollback');
  assert(body(s) === body(m151), 'rollback body differs from 151');
  return true;
}
function checkLive(s) {
  const c = s.replace(/^\s*\/\/[^\n]*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/alter table|disable trigger|enable trigger|lock table/i.test(c), 'DDL / a table lock in PAY1-B6-LIVE');
  assert(/set local app\.qa_fixture_null_tier = 'on'/.test(c) && /set local app\.qa_fixture_null_tier = 'off'/.test(c), 'the switch: SET LOCAL on, then off');
  assert(c.indexOf("= 'on'") < c.indexOf('insert into public.test_attempts', c.indexOf("= 'on'")) && c.indexOf("= 'off'") > c.indexOf("= 'on'"), 'one insert between on and off');
  assert(/const old = Q170 \? await nullTierSub\(ms\[2\]\.id\) : null;/.test(c) && /!!old && old\.access_tier === null/.test(c), 'B-4: no fallback without 170 (old = null → FAIL)');
  for (const id of ["'N-1 ", "'N-1b ", "'N-2 ", "'N-3 "]) assert(c.split(`chk(${id}`).length >= 2, `negative control ${id.trim()} missing`);
  assert(/if \(PRE170 && t170\.applied\) throw new Error/.test(c), '--pre170 must refuse once 170 is applied');
  return true;
}
function checkNoAppPath(files) {
  const bad = [];
  for (const [rel, src] of files) {
    if (rel.startsWith('supabase/migrations/')) {
      for (const m of strip(src).matchAll(/set_config\s*\(\s*([^,]*),/gi)) if (!/^'app\.[a-z_]+'$/.test(m[1].trim()) || m[1].includes('qa_fixture_null_tier')) bad.push(`${rel}: set_config(${m[1].trim().slice(0, 40)})`);
    } else if (src.includes('qa_fixture_null_tier')) bad.push(`${rel} names the switch`);
  }
  assert(bad.length === 0, bad.join('; '));
  return true;
}
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)])) : []);
const appFiles = () => ['app', 'lib', 'services', 'components', 'supabase/migrations'].flatMap((d) => walk(path.join(ROOT, d)))
  .filter((f) => /\.(tsx?|jsx?|cjs|mjs|sql)$/.test(f)).map((f) => { const rel = path.relative(ROOT, f).split(path.sep).join('/'); return [rel, read(rel)]; });

const D = read(DRAFT);
const R = read(RB);
const S151 = read(M151);
const L = read(LIVE);

test('R-1 draft 170: the trigger leaves the tier NULL only when the switch is on AND the mock is a QA fixture; else 151 exactly', () => {
  checkDraft(D);
  const placed = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => /170.*qa_fixture_null_tier/.test(f));
  assert(placed.length === 1 && !fs.existsSync(path.join(ROOT, 'docs/database/drafts/170_draft_qa_fixture_null_tier.sql')), `exactly one 170 in supabase/migrations, no draft left: ${placed}`);
  return 'nested IF, QA exam + fixture prefix, INVOKER, 151 line kept';
});
test('R-2 rollback draft: chain line; the 151 body byte-exactly', () => checkRollback(R, S151) && 'equal to 151');
test('R-3 PAY1-B6-LIVE: no DDL; SET LOCAL on/off around one insert; no fallback without 170; N-1, N-1b, N-2, N-3; --pre170 guard', () => checkLive(L) && '4 controls');
test('R-4 no app path names the switch (migrations: fixed set_config names; app / lib / services / components: none)', () => {
  const files = appFiles();
  assert(files.length > 200, `files scanned ${files.length}`);
  checkNoAppPath(files);
  return `${files.length} files`;
});
test('R-5 negative controls: each mutation is caught', () => {
  const cases = [
    ['switch test removed', () => checkDraft(swap(D, `\n           AND pg_catalog.current_setting('${SWITCH}', true) IS NOT DISTINCT FROM 'on' THEN`, ' THEN'))],
    ['QA lookup before the switch (one flat condition)', () => checkDraft(swap(swap(D, `AND pg_catalog.current_setting('${SWITCH}', true) IS NOT DISTINCT FROM 'on' THEN\n            IF EXISTS (`, `AND EXISTS (`), `            ) THEN\n                NEW.access_tier := NULL;`, `            ) AND pg_catalog.current_setting('${SWITCH}', true) IS NOT DISTINCT FROM 'on' THEN\n                NEW.access_tier := NULL;`))],
    ['QA exam condition removed', () => checkDraft(swap(D, "\n                   AND e.slug = 'qa-syllabus-test'", ''))],
    ['fixture prefix removed', () => checkDraft(swap(D, "\n                   AND t.slug LIKE 'qa-fixture-run-%'", ''))],
    ['SECURITY DEFINER added', () => checkDraft(swap(D, "LANGUAGE plpgsql\nSET search_path = ''", "LANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = ''"))],
    ['151 line changed', () => checkDraft(swap(D, LINE_151, "NEW.access_tier := public.fn_access_tier('MOCK_TEST', NEW.mock_test_id::text);"))],
    ['update branch rewrites', () => checkDraft(swap(D, 'NEW.access_tier := OLD.access_tier;', 'NEW.access_tier := NULL;'))],
    ['extra statement in the draft', () => checkDraft(`${D}\nGRANT EXECUTE ON FUNCTION public.fn_test_attempt_access_tier() TO authenticated;\n`)],
    ['rollback body changed', () => checkRollback(swap(R, '-- recorded once, never rewritten', '-- x'), S151)],
    ['B-4 DDL back', () => checkLive(swap(L, 'const old = Q170 ? await nullTierSub(ms[2].id) : null;', "await q(`alter table public.test_attempts disable trigger trg_test_attempts_access_tier`); const old = Q170 ? await nullTierSub(ms[2].id) : null;"))],
    ['B-4 fallback without 170', () => checkLive(swap(L, 'const old = Q170 ? await nullTierSub(ms[2].id) : null;', 'const old = await nullTierSub(ms[2].id);'))],
    ['switch never set back off', () => checkLive(swap(L, "await q(`set local app.qa_fixture_null_tier = 'off'`);", ''))],
    ['N-3 dropped', () => checkLive(swap(L, "chk('N-3 ", "chk('X-3 "))],
    ['an app file sets the switch', () => checkNoAppPath([['lib/x.ts', `await db.rpc('x', { s: '${SWITCH}' })`]])],
    ['a migration sets a dynamic name', () => checkNoAppPath([['supabase/migrations/x.sql', 'PERFORM set_config(p_name, p_value, true);']])],
  ];
  const missed = cases.filter(([, fn]) => !fires(fn)).map(([n]) => n);
  assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
  return `${cases.length}/${cases.length} caught`;
});

console.log(`QA-NULL-TIER-170 — ${passed}/${passed + failed} passed`);
for (const l of out) console.log(l);
process.exit(failed ? 1 : 0);
