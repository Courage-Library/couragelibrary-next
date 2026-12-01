#!/usr/bin/env node
/**
 * Q3 guard (offline): the live gate scripts/live/test_flags_live.cjs stays NON-WRITING (rule 2026-10-20: a gate's runs
 * must not commit client writes). Checks:
 *   FS-1 the QA PostgREST client only reads (no insert / update / upsert / delete / rpc through it)
 *   FS-2 every SQL write sits in the rolledBack() helper, whose finally is an unconditional ROLLBACK (no COMMIT anywhere)
 *   FS-3 QA identity asserted before connecting; page checks are GETs and SKIP while the flag is off
 *   FS-4 registered in the CI live job (not offline / not a smoke)
 *   FS-5 LOCAL-SIGNIN-GUARD (owner, 2026-12-01): no QA sign-in outside CI — CI_SIGNIN = (CI === 'true'); the qa-session
 *        sign-in helpers are reached ONLY through wrappers that refuse when CI_SIGNIN is false; every check that signs in
 *        returns SKIP first when CI_SIGNIN is false; FS-5n negative controls (each broken variant is caught)
 * Run: node scripts/test_flags_live_static.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'scripts/live/test_flags_live.cjs'), 'utf8').replace(/\r\n/g, '\n');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
const check = (id, name, ok, info = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${ok ? '' : ` — ${info}`}`);
};

check('FS-1', 'the QA PostgREST client only reads', !/sb\.(rpc|from\([^)]*\)\s*\.(insert|update|upsert|delete))/.test(code) && !/\.(insert|update|upsert|delete)\(/.test(code));
const helper = code.slice(code.indexOf('const rolledBack = async'), code.indexOf('const rpc = async'));
check('FS-2a', 'rolledBack(): safeBegin (LIVE-LOCK-SWEEP: timeouts + rollback on stop) … finally ROLLBACK (unconditional)', /await safeBegin\(pg\);[\s\S]*finally \{\s*await pg\.query\('ROLLBACK'\);\s*\}/.test(helper));
check('FS-2b', 'no COMMIT anywhere', !/COMMIT/i.test(code));
const outside = code.replace(/rolledBack\(async[\s\S]*?\}\)\);/g, '');
check('FS-2c', 'no SQL write outside rolledBack()', !/\b(insert into|update user_profiles|delete from)\b/i.test(outside), (outside.match(/\b(insert into|update \w+|delete from)\b/i) || [''])[0]);
check('FS-3', 'QA identity asserted first; page checks are GETs that SKIP when the flag is off',
  code.indexOf('assertQaEmail(EMAIL)') > 0 && code.indexOf('assertQaEmail(EMAIL)') < code.indexOf('pg.connect()') && /if \(process\.env\[flag\] !== 'true'\) return 'SKIP';/.test(code) && !/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(code));
const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8').replace(/\r\n/g, '\n');
// CI-LIVE-SPLIT-1: the flags gate belongs to the live-gates job
const live = wf.slice(wf.indexOf('\n  live-gates:')); // live-gates is the last job
check('FS-4', 'registered in the live-gates job only', /"\$Q FLAGS-LIVE -- node scripts\/live\/test_flags_live\.cjs \$B"/.test(live) && (wf.match(/test_flags_live\.cjs/g) || []).length === 1);

const SIGNIN = /\b(qaUserClient|qaCookies|qaSession|qaAccessToken|qaBrowserLogin|elevateToAal2)\b/;
function signInGuardWhy(c) {
  const why = [];
  if (!/const CI_SIGNIN = process\.env\.CI === 'true';/.test(c)) why.push('CI_SIGNIN is not exactly CI === "true"');
  // the raw helpers appear only inside the two refusing wrappers
  const wrappers = [...c.matchAll(/const (signedInClient|signedInCookies) = \([^)]*\) => \{\s*if \(!CI_SIGNIN\) throw new Error\('LOCAL_SIGNIN_REFUSED'\);\s*return qaHelpers\.(qaUserClient|qaCookies)\([^)]*\);\s*\};/g)];
  if (wrappers.length !== 2) why.push(`refusing wrappers: ${wrappers.length} of 2`);
  const rest = wrappers.reduce((t, m) => t.replace(m[0], ''), c);
  const raw = rest.split('\n').filter((l) => SIGNIN.test(l));
  if (raw.length) why.push(`a raw QA sign-in outside the wrappers: ${raw[0].trim().slice(0, 80)}`);
  // every check that signs in skips first outside CI
  for (const t of c.split(/await test\(/).slice(1)) {
    const i = t.search(/signedIn(Client|Cookies)\(/);
    if (i < 0) continue;
    const guard = t.indexOf("if (!CI_SIGNIN) return 'SKIP';");
    if (guard < 0 || guard > i) why.push(`a check signs in without skipping outside CI: ${t.slice(0, 40).replace(/\s+/g, ' ')}`);
  }
  return why;
}
const guardWhy = signInGuardWhy(code);
check('FS-5', 'no QA sign-in outside CI (skip + refusing wrappers)', guardWhy.length === 0, guardWhy.join('; '));
{
  const mut = (a, b) => (code.includes(a) ? code.replace(a, b) : null);
  const variants = [
    ['the FL-5 skip removed', mut("      if (!CI_SIGNIN) return 'SKIP';\n      const sb = await signedInClient(EMAIL);", '      const sb = await signedInClient(EMAIL);')],
    ['the FL-6 skip removed', mut("        if (!CI_SIGNIN) return 'SKIP';\n        const cookies", '        const cookies')],
    ['a wrapper that does not refuse', mut("const signedInClient = (email) => {\n  if (!CI_SIGNIN) throw new Error('LOCAL_SIGNIN_REFUSED');", 'const signedInClient = (email) => {')],
    ['a raw sign-in call', mut('const sb = await signedInClient(EMAIL);', 'const sb = await qaHelpers.qaUserClient(EMAIL);')],
    ['CI_SIGNIN always true', mut("const CI_SIGNIN = process.env.CI === 'true';", 'const CI_SIGNIN = true;')],
  ];
  const missed = variants.filter(([, v]) => v === null || signInGuardWhy(v).length === 0).map(([n, v]) => (v === null ? `${n} (anchor missing)` : n));
  check('FS-5n', `negative controls: ${variants.length} broken variants caught`, missed.length === 0, `not caught: ${missed.join(', ')}`);
}

console.log(`\nFLAGS-LIVE static: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
