#!/usr/bin/env node
/**
 * PAY-1 B3 part 1 — offline gate (static; no network) for migration 147 and its rollback (owner decisions 2026-11-15).
 *   P4-01 seeds: MISTAKE_VAULT → FREE only where no admin changed it (updated_by IS NULL); MISTAKE_DRILLS PRO, never
 *         overwriting an existing row
 *   P4-02 fn_access_allowed_many: DEFINER, STABLE, search_path '', ≤ 500 keys, the SAME rule as fn_access_allowed
 *         (switch off → allowed; FREE → allowed; else the caller's own Pro via fn_has_pro_self, never for anon); EXECUTE
 *         anon + authenticated + service_role, not PUBLIC; allow-list + P-9 entries
 *   P4-03 the thread / flashcard read policies, the flashcard review and both battle functions decide through the central
 *         check (or refuse PRO) and read no user_entitlements; the two search_indexes read policies are dropped
 *   P4-04 rollback: chain line; restores the live definitions (incl. the old entitlement reads), both search policies,
 *         drops fn_access_allowed_many, reverts the seeds only where no admin changed them
 *   P4-05 negative controls
 * Run: node scripts/test_pay1_b3.cjs
 */
const fs = require('fs');
const path = require('path');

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
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 800)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const MIG = 'supabase/migrations/20261116000147_pay1_b3_central_checks.sql';
const RB = 'docs/database/rollback/147_rollback.sql';
const block = (sql, startRx) => {
  const m = sql.match(startRx);
  if (!m) return '';
  const rest = sql.slice(m.index);
  const end = rest.search(/\n\$(?:function)?\$;?\n/);
  return end < 0 ? rest : rest.slice(0, end + 4);
};

const seedCheck = (sql) => {
  if (!/UPDATE public\.access_policies SET tier = 'FREE'[^;]*WHERE item_kind = 'FEATURE' AND item_key = 'MISTAKE_VAULT' AND tier = 'PRO' AND updated_by IS NULL;/.test(sql.replace(/\s+/g, ' '))) return 'MISTAKE_VAULT seed must only change an untouched PRO row';
  if (!/INSERT INTO public\.access_policies \(item_kind, item_key, tier\) VALUES \('FEATURE', 'MISTAKE_DRILLS', 'PRO'\)\s+ON CONFLICT \(item_kind, item_key\) DO NOTHING;/.test(sql)) return 'MISTAKE_DRILLS seed must not overwrite';
  return null;
};
const manyCheck = (sql) => {
  const f = block(sql, /CREATE OR REPLACE FUNCTION public\.fn_access_allowed_many\(p_kind text, p_keys text\[\]\)/);
  if (!f) return 'fn_access_allowed_many missing';
  if (!/LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''/.test(f)) return 'DEFINER / STABLE / search_path';
  if (!/cardinality\(p_keys\) > 500/.test(f)) return '≤ 500 keys';
  if (!/IF v_on IS TRUE AND auth\.uid\(\) IS NOT NULL THEN\s+v_pro := public\.fn_has_pro_self\(\);/.test(f)) return 'Pro only for a signed-in caller, only when the switch is on';
  if (!/\(v_on IS DISTINCT FROM true OR t\.tier = 'FREE' OR v_pro\)/.test(f)) return 'not the fn_access_allowed rule';
  if (!/public\.fn_access_tier\(p_kind, k\.key\)/.test(f)) return 'tier from fn_access_tier';
  if (!sql.includes('REVOKE ALL ON FUNCTION public.fn_access_allowed_many(text, text[]) FROM PUBLIC;') || !sql.includes('GRANT EXECUTE ON FUNCTION public.fn_access_allowed_many(text, text[]) TO anon, authenticated, service_role;')) return 'grants';
  return null;
};
const centralCheck = (sql) => {
  const thr = (sql.match(/ALTER POLICY "p_threads_read_public"[\s\S]*?;\n/) || [''])[0];
  const fca = (sql.match(/ALTER POLICY "p_fcards_select"[\s\S]*?;\n/) || [''])[0];
  if (!/public\.fn_access_allowed\('COURSE', c\.id::text\)/.test(thr) || /user_entitlements|access_tier|is_free_preview/.test(thr)) return 'thread policy not on the central check';
  if (!/public\.fn_access_allowed\('FEATURE', 'FLASHCARDS'\)/.test(fca) || /user_entitlements/.test(fca)) return 'flashcard policy not on the central check';
  if (!/DROP POLICY "p_search_indexes_read_public" ON public\.search_indexes;/.test(sql) || !/DROP POLICY "p_search_indexes_read_auth" ON public\.search_indexes;/.test(sql)) return 'search policies not dropped';
  const rev = block(sql, /CREATE OR REPLACE FUNCTION public\.fn_submit_flashcard_review\(/);
  if (!/v_has_pro := public\.fn_access_allowed\('FEATURE', 'FLASHCARDS'\);/.test(rev) || /user_entitlements/.test(rev)) return 'flashcard review not on the central check';
  const bat = block(sql, /CREATE OR REPLACE FUNCTION public\.fn_find_or_create_battle_room\(/);
  const join = block(sql, /CREATE OR REPLACE FUNCTION public\.fn_join_battle_by_code\(/);
  if (!/IF p_access_tier IS DISTINCT FROM 'FREE' THEN\s+RETURN jsonb_build_object\('success', false/.test(bat) || /user_entitlements/.test(bat)) return 'battle arena: PRO not refused / entitlement read left';
  if (!/IF v_access_tier IS DISTINCT FROM 'FREE' THEN\s+RETURN jsonb_build_object\('success', false/.test(join) || /user_entitlements/.test(join)) return 'battle join: PRO not refused / entitlement read left';
  if (/user_entitlements/.test(sql.replace(/^--.*$/gm, ''))) return 'an entitlement read is left in 147';
  return null;
};
const rollbackCheck = (rb) => {
  if (!/^-- ROLLBACK-CHAIN: run first: /m.test(rb)) return 'chain line';
  for (const f of ['fn_join_battle_by_code', 'fn_find_or_create_battle_room', 'fn_submit_flashcard_review']) if (!rb.includes(`CREATE OR REPLACE FUNCTION public.${f}(`)) return `restores ${f}`;
  if ((rb.match(/user_entitlements/g) || []).length < 5) return 'the live definitions (with their entitlement reads) are not restored';
  if (!/CREATE POLICY "p_search_indexes_read_public"/.test(rb) || !/CREATE POLICY "p_search_indexes_read_auth"/.test(rb)) return 'search policies not restored';
  if (!/ALTER POLICY "p_fcards_select"/.test(rb) || !/ALTER POLICY "p_threads_read_public"/.test(rb)) return 'policies not restored';
  if (!/DROP FUNCTION IF EXISTS public\.fn_access_allowed_many\(text, text\[\]\);/.test(rb)) return 'fn_access_allowed_many not dropped';
  if (!/DELETE FROM public\.access_policies WHERE item_kind = 'FEATURE' AND item_key = 'MISTAKE_DRILLS' AND updated_by IS NULL;/.test(rb)) return 'MISTAKE_DRILLS revert must spare an admin row';
  if (!/AND item_key = 'MISTAKE_VAULT' AND tier = 'FREE' AND updated_by IS NULL;/.test(rb.replace(/\s+/g, ' '))) return 'MISTAKE_VAULT revert must spare an admin row';
  return null;
};

const SQL = read(MIG);
const RBS = read(RB);
test('P4-01 seeds: MISTAKE_VAULT → FREE only where untouched; MISTAKE_DRILLS PRO without overwriting', () => {
  const why = seedCheck(SQL);
  assert(why === null, why);
});
test('P4-02 fn_access_allowed_many: DEFINER, STABLE, search_path "", ≤ 500 keys, the fn_access_allowed rule; anon + authenticated; allow-list + P-9', () => {
  const why = manyCheck(SQL);
  assert(why === null, why);
  const a = JSON.parse(read('scripts/secdef/allowlist.json'));
  const e = a.functions['fn_access_allowed_many(p_kind text, p_keys text[])'];
  assert(e && e.class === 'A' && e.client.join() === 'anon,authenticated' && e.search_path === '""' && a.public_ok.includes('fn_access_allowed_many(p_kind text, p_keys text[])'), 'allow-list entry');
  assert(/fn_access_allowed_many: '[^']{20,}'/.test(read('scripts/test_sec_hotfix4_rls.cjs')), 'RLS P-9 entry');
});
test('P4-03 thread / flashcard policies, flashcard review and both battle functions on the central check (or PRO refused); no entitlement read left; search policies dropped', () => {
  const why = centralCheck(SQL);
  assert(why === null, why);
});
test('P4-04 rollback restores the live definitions + both search policies, drops fn_access_allowed_many, reverts seeds only where untouched', () => {
  const why = rollbackCheck(RBS);
  assert(why === null, why);
});
// P4-06 the four client RPCs: the feature guard sits right after the sign-in check (before any work)
const guardCheck = (sql) => {
  const want = [
    ['fn_memory_lock_add', 'MEMORY_LOCK', /RETURN jsonb_build_object\('success', false, 'code', 'NOT_SIGNED_IN'\);\s+END IF;\s+-- PAY-1 B3[^\n]*\n\s+IF NOT public\.fn_access_allowed\('FEATURE', 'MEMORY_LOCK'\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'PRO_REQUIRED'\);/],
    ['fn_memory_lock_answer', 'MEMORY_LOCK', /RETURN jsonb_build_object\('success', false, 'code', 'NOT_SIGNED_IN'\);\s+END IF;\s+-- PAY-1 B3[^\n]*\n\s+IF NOT public\.fn_access_allowed\('FEATURE', 'MEMORY_LOCK'\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'PRO_REQUIRED'\);/],
    ['fn_generate_mistake_drill', 'MISTAKE_DRILLS', /'Authentication required to generate a drill\.'\);\s+END IF;\s+-- PAY-1 B3[^\n]*\n\s+IF NOT public\.fn_access_allowed\('FEATURE', 'MISTAKE_DRILLS'\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'PRO_REQUIRED'/],
    ['fn_submit_mistake_drill', 'MISTAKE_DRILLS', /'Authentication required to submit a drill\.'\);\s+END IF;\s+-- PAY-1 B3[^\n]*\n\s+IF NOT public\.fn_access_allowed\('FEATURE', 'MISTAKE_DRILLS'\) THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'PRO_REQUIRED'/],
  ];
  for (const [fn, , rx] of want) {
    const body = block(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`));
    if (!body) return `${fn} missing from 147`;
    if (!rx.test(body)) return `${fn}: the feature guard is not right after the sign-in check`;
  }
  return null;
};
test('P4-06 Memory Lock (add / answer) → MEMORY_LOCK and drills (generate / submit) → MISTAKE_DRILLS, guarded right after sign-in; rollback restores all four unguarded', () => {
  const why = guardCheck(SQL);
  assert(why === null, why);
  for (const fn of ['fn_memory_lock_add', 'fn_memory_lock_answer', 'fn_generate_mistake_drill', 'fn_submit_mistake_drill']) {
    const body = block(RBS, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`));
    assert(body && !/PRO_REQUIRED/.test(body), `rollback restores ${fn} without the guard`);
  }
});

// P4-07 (B3 app) the static gate: no Free / Pro DECISION outside the central check. Flagged in app / lib / services /
// components: own entitlement reads, fn_has_pro calls, PremiumEntitlementService gating calls, is_free reads, a hasPro
// name, the retired lesson rule. Allowed only in reviewed files, each with its reason.
const B3_ALLOW = {
  'lib/access/policy.ts': 'the central check itself',
  'lib/payments/pro-server.ts': 'the Pro primitive (fn_has_pro / own entitlement end) behind billing status + pricing — no feature decision',
  'services/billing.service.ts': '/billing shows the Pro status (display only)',
  'app/(site)/billing/page.tsx': '/billing shows the Pro status (display only)',
  'lib/admin/today.ts': 'admin dashboard counts',
  'lib/admin/dashboard.ts': 'ADMIN-UX-15 admin Dashboard counts (Pro members, Library Pro ending) — display only, no feature decision',
  'app/(site)/admin/students/library-pro/page.tsx': 'admin tooling: Library Pro grants',
  'services/admin-premium.service.ts': 'admin tooling: grant / revoke (the quota report went with 148)',
  // ADMIN-UX-13 (owner, 14 Dec 2026): Admin › Students DISPLAYS the plan — no Free / Pro decision, nothing is locked or
  // unlocked; the rule is fn_has_pro's, mirrored in isProEntitlement and proven equal by ADMIN-UX-13 U-11
  'lib/admin/students-directory.ts': 'admin tooling: Students plan tag + "On Pro" count (display only; ADMIN-UX-13 U-11 = fn_has_pro)',
  'app/(site)/admin/students/actions.ts': 'admin tooling: the Students panel plan + Pro history (read-only display, admin only)',
};
const B3_RULE = /from\(['"]user_entitlements['"]\)|rpc\(['"]fn_has_pro['"]|PremiumEntitlementService\.(check|authorize)\w*\(|\.is_free\b|\bhasPro\b|isLessonLocked|lessonAccessLevel|getViewerAccess|getLessonAccessSettings/;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:"'`])\/\/[^\n]*/g, (m, p) => p);
const b3Walk = (d) => (fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? b3Walk(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : [])) : []);
const proRuleHits = (files) => {
  const hits = [];
  for (const [rel, src] of files) {
    if (B3_ALLOW[rel]) continue;
    strip(src).split('\n').forEach((l, i) => { if (B3_RULE.test(l)) hits.push(`${rel}:${i + 1}`); });
  }
  return hits;
};
const B3_FILES = ['app', 'lib', 'services', 'components'].flatMap(b3Walk).map((rel) => [rel, read(rel)]);
test('P4-07 (B3 app) no Free / Pro decision outside the central check: no own entitlement read, fn_has_pro, PremiumEntitlementService gate, is_free read, hasPro or retired lesson rule outside the reviewed allow-list', () => {
  const hits = proRuleHits(B3_FILES);
  assert(hits.length === 0, `outside the central check: ${hits.join(', ')}`);
  for (const f of Object.keys(B3_ALLOW)) assert(fs.existsSync(path.join(ROOT, f)), `allow-list entry for a missing file: ${f} (remove it)`);
  return `${B3_FILES.length} files scanned; ${Object.keys(B3_ALLOW).length} reviewed exceptions`;
});

// P4-08 LESSON-PERF-B3 (owner decision 2026-11-18): the cached anonymous LESSON answer.
// (a) every app write to the access policy or the switch (the three admin RPCs, or a direct write to access_policies /
//     access_settings) sits in a function that calls revalidateTag(ACCESS_CACHE_TAG) AFTER the write;
// (b) the cache itself: anonymous only (any sb-* cookie → live), the answer from fn_access_allowed_many via the public
//     (no-user) client, the switch in the key, the tag on both caches, errors never cached (thrown) and → null → live,
//     only in lib/access/policy.ts and only for LESSON.
const POLICY_WRITE = /rpc\(\s*['"](?:fn_access_policy_set|fn_access_policy_clear|fn_paywall_set)['"]|from\(\s*['"](?:access_policies|access_settings)['"]\s*\)\s*\.\s*(?:insert|update|upsert|delete)\b/;
const fnChunks = (src) => strip(src).split(/\n(?=(?:export\s+)?(?:async\s+)?function\s|export\s+const\s+\w+\s*=\s*async)/);
const writeChecks = (files) => {
  const bad = [];
  let writes = 0;
  for (const [rel, src] of files) {
    for (const chunk of fnChunks(src)) {
      const m = chunk.match(POLICY_WRITE);
      if (!m) continue;
      writes++;
      const after = chunk.slice(m.index);
      if (!/revalidateTag\(\s*ACCESS_CACHE_TAG\s*\)/.test(after)) bad.push(`${rel}: ${(chunk.match(/function\s+(\w+)|const\s+(\w+)/) || [])[1] || '?'}`);
    }
  }
  return { bad, writes };
};
const cacheCheck = (policy, files) => {
  const s = strip(policy);
  const a = s.slice(s.indexOf('async function anonLessonAccess'), s.indexOf('export interface AccessPolicyRow'));
  assert(s.indexOf('async function anonLessonAccess') > 0 && a.length > 100 && a.length < 4000, 'anonLessonAccess not found');
  assert(/getAll\(\)\.some\(\(c\) => c\.name\.startsWith\("sb-"\)\)\) return null;/.test(a), 'any sb-* cookie must go to the live check');
  assert(/createPublicServerSupabaseClient\(\)/.test(a) && /rpc\("fn_access_allowed_many"/.test(a) && !/createServerSupabaseClient\(\)|createAdminServerSupabaseClient\(\)/.test(a), 'the anonymous answer comes from fn_access_allowed_many via the public (no-user) client only');
  assert(/\["access-anon", "v1", "LESSON", sw, digest\]/.test(a), 'cache key = LESSON + switch + hashed keys');
  assert((s.match(/tags: \[ACCESS_CACHE_TAG\]/g) || []).length === 2 && /export const ACCESS_CACHE_TAG = "access-policy";/.test(s), 'both caches carry ACCESS_CACHE_TAG');
  assert(/if \(error \|\| !Array\.isArray\(data\)\) throw/.test(a) && /throw new Error\("ACCESS_ANON_INCOMPLETE"\)/.test(a) && /catch \{\s*return null;/.test(a), 'errors are thrown (never cached) and fall back to the live check');
  assert(/if \(error \|\| !data\) throw new Error\("ACCESS_SWITCH_READ_FAILED"\)/.test(s), 'a missing / failed switch read is never cached');
  assert(/if \(kind === "LESSON"\) \{\s*const cached = await anonLessonAccess\(want\);\s*if \(cached\) return cached;\s*\}/.test(s), 'only LESSON uses the cache; null → live');
  const elsewhere = files.filter(([rel, src]) => rel !== 'lib/access/policy.ts' && /ACCESS_CACHE_TAG/.test(src) && /unstable_cache\(/.test(src) && /fn_access_allowed/.test(src)).map(([rel]) => rel);
  assert(elsewhere.length === 0, `an access answer cached outside lib/access/policy.ts: ${elsewhere.join(', ')}`);
};
test('P4-08 (LESSON-PERF-B3) every access-policy / switch write invalidates the anonymous cache; the cache is anonymous-only, keyed by the switch, fail-closed', () => {
  const { bad, writes } = writeChecks(B3_FILES);
  assert(writes >= 3, `expected the 3 admin writes, found ${writes}`);
  assert(bad.length === 0, `policy write without revalidateTag(ACCESS_CACHE_TAG): ${bad.join(', ')}`);
  cacheCheck(read('lib/access/policy.ts'), B3_FILES);
  return `${writes} policy writes invalidate the cache; anonymous-only cache checked`;
});

test('P4-05 negative controls: each mutation is caught', () => {
  const muts = [
    ['an own entitlement read in a feature service', proRuleHits([['services/mistake.service.ts', 'const { data } = await supabase.from("user_entitlements").select("id");']]).length ? 'caught' : null],
    ['an is_free decision in a page', proRuleHits([['app/(site)/mock-tests/page.tsx', 'if (mock.is_free) showAll();']]).length ? 'caught' : null],
    ['a hasPro flag in a component', proRuleHits([['components/x.tsx', 'const locked = !hasPro;']]).length ? 'caught' : null],
    ['Memory Lock answer guard removed', guardCheck(SQL.replace(/(CREATE OR REPLACE FUNCTION public\.fn_memory_lock_answer[\s\S]*?)IF NOT public\.fn_access_allowed\('FEATURE', 'MEMORY_LOCK'\) THEN/, "$1IF false THEN"))],
    ['drill guard on the wrong feature', guardCheck(SQL.replace(/(CREATE OR REPLACE FUNCTION public\.fn_generate_mistake_drill[\s\S]*?)'MISTAKE_DRILLS'/, "$1'MISTAKE_VAULT'"))],
    ['seed overwrites an admin choice', seedCheck(SQL.replace(" AND tier = 'PRO' AND updated_by IS NULL;", ';'))],
    ['batched check treats anon as Pro', manyCheck(SQL.replace('IF v_on IS TRUE AND auth.uid() IS NOT NULL THEN', 'IF v_on IS TRUE THEN'))],
    ['batched check ignores the switch', manyCheck(SQL.replace('(v_on IS DISTINCT FROM true OR t.tier = ', '(t.tier = '))],
    ['batched check granted to PUBLIC', manyCheck(SQL.replace('REVOKE ALL ON FUNCTION public.fn_access_allowed_many(text, text[]) FROM PUBLIC;\n', ''))],
    ['flashcard policy keeps an entitlement read', centralCheck(SQL.replace("public.fn_access_allowed('FEATURE', 'FLASHCARDS') OR", "(EXISTS (SELECT 1 FROM user_entitlements ue WHERE ue.user_id = auth.uid())) OR"))],
    ['a search policy kept', centralCheck(SQL.replace('DROP POLICY "p_search_indexes_read_auth" ON public.search_indexes;\n', ''))],
    ['PRO battle arenas allowed', centralCheck(SQL.replace("IF p_access_tier IS DISTINCT FROM 'FREE' THEN", 'IF false THEN'))],
    ['rollback forgets to drop the batched check', rollbackCheck(RBS.replace('DROP FUNCTION IF EXISTS public.fn_access_allowed_many(text, text[]);\n', ''))],
    ['rollback deletes an admin MISTAKE_DRILLS row', rollbackCheck(RBS.replace("AND item_key = 'MISTAKE_DRILLS' AND updated_by IS NULL;", "AND item_key = 'MISTAKE_DRILLS';"))],
    // P4-08 (LESSON-PERF-B3)
    ...(() => {
      const ACT = 'app/(site)/admin/access/actions.ts';
      const act = read(ACT);
      const pol = read('lib/access/policy.ts');
      const TAG_LINE = '  revalidateTag(ACCESS_CACHE_TAG); // LESSON-PERF-B3: the cached anonymous answer follows this change on the next request\n';
      const noTag = (n) => { let i = -1; for (let k = 0; k <= n; k++) i = act.indexOf(TAG_LINE, i + 1); return i < 0 ? act : act.slice(0, i) + act.slice(i + TAG_LINE.length); };
      const writesBad = (files) => (writeChecks(files).bad.length ? 'caught' : null);
      const cacheBad = (p) => { try { cacheCheck(p, B3_FILES); return null; } catch { return 'caught'; } };
      return [
        ['the switch action does not invalidate the cache', writesBad([[ACT, noTag(2)]])],
        ['the policy-set action does not invalidate the cache', writesBad([[ACT, noTag(0)]])],
        ['a new direct policy write without invalidation', writesBad([['services/x.service.ts', 'export async function f() {\n  await admin.from("access_policies").update({ tier: "FREE" });\n}\n']])],
        ['the cache serves a signed-in request', cacheBad(pol.replace('if (jar.getAll().some((c) => c.name.startsWith("sb-"))) return null;', ''))],
        ['the cached answer read with the session client', cacheBad(pol.replace('const anon = createPublicServerSupabaseClient();', 'const anon = await createServerSupabaseClient();'))],
        ['the switch left out of the cache key', cacheBad(pol.replace('["access-anon", "v1", "LESSON", sw, digest]', '["access-anon", "v1", "LESSON", digest]'))],
        ['a failed read cached as an answer', cacheBad(pol.replace('if (error || !Array.isArray(data)) throw new Error("ACCESS_ANON_READ_FAILED");', 'if (error || !Array.isArray(data)) return [];'))],
        ['the cache used for every kind', cacheBad(pol.replace('if (kind === "LESSON") {', 'if (kind) {'))],
      ];
    })(),
  ];
  const missed = muts.filter(([, w]) => w === null).map(([k]) => k);
  assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
  return `${muts.length} mutations caught`;
});

console.log(`\nPAY-1 B3: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
