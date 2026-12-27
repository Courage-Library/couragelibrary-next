/**
 * #54 SECURITY DEFINER ratchet (permanent gate, beside P-9; SECDEF-S2-1, architect-approved).
 * Baseline / reviewed allow-list: scripts/secdef/allowlist.json (every SECURITY DEFINER function in public, its class,
 * its client grants and a one-line reason). Live catalogue (verified TLS, BEGIN READ ONLY).
 *   SR-0 minimum coverage: ≥ 1 function scanned and the live count is reported (GATE-HYGIENE-1)
 *   SR-1 no NEW SECURITY DEFINER function: every live one is in the allow-list (review + add it there first)
 *   SR-2 no new client exposure: anon / authenticated / PUBLIC EXECUTE only as listed for that function
 *   SR-3 anon / PUBLIC EXECUTE on a callable function only with public_ok (P-9 SECDEF_PUBLIC_OK)
 *   SR-4 search_path pinned to '' or 'public, pg_temp' on every function
 *   SR-5 counts may only go down: total, client-executable callable, anon-or-PUBLIC, and per class ≤ max
 *        SECDEF-RATCHET-EXACT (owner, 2026-12-03): and EXACT — every category's live count = its max (both directions):
 *        a max above the live count (an undocumented raise, or a drop without lowering max) FAILS: "lower max in the
 *        allow-list". SR-5n negative controls: count above max → FAIL; max above count → FAIL; the current state → PASS
 * Reductions (revoked grants, dropped functions) pass and are listed as NOTE so the baseline can be tightened.
 * PENDING (SECURITY-HARDENING 167): an allow-list entry with pending_migration (a reviewed function whose migration is
 *   not applied yet) that is NOT live is subtracted from max (total, its class, and its client categories) and is not a
 *   "dropped" NOTE; once live it counts like any other entry. SR-5p: the subtraction is exact (negative controls).
 * REPLACE (SECDEF-PENDING-REPLACE, owner 2026-12-26): a pending entry with "replaces": "<allow-list signature>" is a DROP +
 *   CREATE in one migration; max already describes the state after the apply. While the new signature is not live, its
 *   share is subtracted AND the replaced entry's share added back (net 0 for the same class and grants). SR-1 FAILS when
 *   the replaced signature is not a (non-pending) allow-list entry, two entries replace the same one, "replaces" stays
 *   without pending_migration, both signatures are live, or neither is. Pure: replaceProblems / effectiveMax / liveCounts,
 *   tested offline by scripts/ci/test_secdef_pending_replace.cjs.
 * Run: node scripts/test_secdef_ratchet.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('./db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const fs = require('fs');
const path = require('path');
const { ROOT, dbTarget } = require('./db/_db-env.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/secdef/allowlist.json'), 'utf8'));

// SR-5 (SECDEF-RATCHET-EXACT): every category's live count must EQUAL its max. Above → a new / widened function without
// review; below → slack (an undocumented raise, or a drop / revoke whose max was not lowered). Pure, so SR-5n can test it.
// PENDING: max minus every pending_migration entry that is not live yet (its class, total and client categories)
// REPLACE: a valid "replaces" (see validReplace) adds the replaced entry's share back (d = +1): net 0 for the same shape
function effectiveMax(max, functions, liveSigs) {
  const out = { ...max };
  const pending = Object.entries(functions).filter(([sig, b]) => b.pending_migration && !liveSigs.has(sig));
  const share = (b, d) => {
    out.total += d;
    if (b.class in out && b.class !== 'A' && b.class !== 'C') out[b.class] += d;
    if (b.client.length && (b.class === 'A' || b.class === 'C')) out[b.class] += d;
    if (b.client.length && b.class !== 'B-trigger') out.client_executable_callable += d;
    if (b.client.includes('anon') || b.client.includes('PUBLIC')) out.anon_or_public += d;
  };
  for (const [sig, b] of pending) {
    share(b, -1);
    if (validReplace(functions, sig)) share(functions[b.replaces], +1);
  }
  return { max: out, pending: pending.map(([sig, b]) => `${sig} (${b.pending_migration}${'replaces' in b ? `; replaces ${b.replaces}` : ''})`) };
}

// REPLACE: "replaces" counts only on a pending entry, naming a DIFFERENT, NON-pending allow-list entry that no other pending
// entry replaces. Anything else is an SR-1 FAIL (replaceProblems) and the arithmetic treats the entry as a plain add.
function validReplace(functions, sig) {
  const b = functions[sig];
  if (!b || !('replaces' in b) || !b.pending_migration) return false;
  const r = b.replaces;
  if (typeof r !== 'string' || r === sig || !Object.prototype.hasOwnProperty.call(functions, r) || functions[r].pending_migration) return false;
  return Object.entries(functions).filter(([, o]) => o.pending_migration && o.replaces === r).length === 1;
}

// SR-1 REPLACE (pure): before the apply the replaced signature is live and the new one is not; after it the new one is
// live and the replaced one gone. fail = SR-1 FAIL lines; done = replaced signatures whose replacement is live (not a
// "lower max" drop); notes = apply-change reminders.
function replaceProblems(functions, liveSigs) {
  const fail = [];
  const notes = [];
  const done = new Set();
  for (const [sig, b] of Object.entries(functions)) {
    if (!('replaces' in b)) continue;
    const r = b.replaces;
    if (!b.pending_migration) { fail.push(`${sig}: "replaces" without pending_migration — the apply change removes the replaced entry, the marker and "replaces" together`); continue; }
    if (typeof r !== 'string' || !Object.prototype.hasOwnProperty.call(functions, r)) { fail.push(`${sig}: replaces ${r} — not in the allow-list`); continue; }
    if (r === sig || functions[r].pending_migration) { fail.push(`${sig}: replaces ${r} — must name a different, non-pending allow-list entry`); continue; }
    if (!validReplace(functions, sig)) { fail.push(`${sig}: replaces ${r} — another pending entry replaces it too`); continue; }
    const newLive = liveSigs.has(sig);
    const oldLive = liveSigs.has(r);
    if (newLive && oldLive) fail.push(`${sig} replaces ${r} but BOTH are live — the migration must DROP the replaced signature`);
    else if (!newLive && !oldLive) fail.push(`${sig} replaces ${r} but NEITHER is live — the replaced function is gone before the apply`);
    else if (newLive) { done.add(r); notes.push(`${sig} replaced ${r} (applied): remove the replaced entry, the pending_migration marker and "replaces"`); }
  }
  return { fail, notes, done };
}

const clientOf = (f) => [f.anon && 'anon', f.auth && 'authenticated', f.pub && 'PUBLIC'].filter(Boolean);
// SR-5 live counts (pure; unchanged rules, moved out of SR-5 so the replace arithmetic can be tested offline)
function liveCounts(live, functions) {
  const cls = (f) => (functions[f.sig] || {}).class;
  return {
    total: live.length,
    client_executable_callable: live.filter((f) => !f.trg && clientOf(f).length).length,
    anon_or_public: live.filter((f) => f.anon || f.pub).length,
    A: live.filter((f) => cls(f) === 'A' && clientOf(f).length).length,
    C: live.filter((f) => cls(f) === 'C' && clientOf(f).length).length,
    'B-trigger': live.filter((f) => f.trg).length,
    'B-service': live.filter((f) => cls(f) === 'B-service').length,
    'B-internal': live.filter((f) => cls(f) === 'B-internal').length,
  };
}

function sr5Problems(counts, max) {
  const over = Object.entries(counts).filter(([k, n]) => n > max[k]).map(([k, n]) => `${k} ${n} > max ${max[k]}`);
  const under = Object.entries(counts).filter(([k, n]) => n < max[k]).map(([k, n]) => `${k} ${n} < max ${max[k]} — lower max in the allow-list`);
  const unknown = Object.keys(max).filter((k) => !(k in counts)).map((k) => `max.${k} has no live count`);
  return [...over, ...under, ...unknown];
}

async function main() {
  const { Client } = require('pg'); // loaded here so the pure functions above can be required offline (no node_modules)
  console.log('#54 SECURITY DEFINER ratchet');
  // RUNBOOK (owner rule 2026-11-15): also part of the LOCAL test cycle of every migration that adds tables, policies or
  // functions — node scripts/test_secdef_ratchet.cjs --local=54329 (a throwaway LOCAL PostgreSQL only)
  const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
  if (LOCAL && !/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = LOCAL ? new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' }) : new Client({ ...dbTarget().pg });
  c.on('error', () => {});
  await c.connect();
  let live;
  try {
    await safeBegin(c, { readOnly: true });
    live = (await c.query(`SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' sig, (p.prorettype = 'trigger'::regtype) trg,
        (SELECT substring(x from 13) FROM unnest(coalesce(p.proconfig, '{}')) x WHERE x LIKE 'search_path=%' LIMIT 1) sp,
        has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
        EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') pub
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef ORDER BY 1`)).rows;
    await c.query('ROLLBACK');
  } finally {
    await c.end().catch(() => {});
  }
  const notes = [];

  await test('SR-0 minimum coverage: SECURITY DEFINER functions scanned', async () => {
    assert(live.length >= 1 && Object.keys(base.functions).length >= 1, `live ${live.length}, allow-list ${Object.keys(base.functions).length}`);
    return `${live.length} live, ${Object.keys(base.functions).length} in the allow-list`;
  });

  await test('SR-1 no new SECURITY DEFINER function outside the reviewed allow-list', async () => {
    const unknown = live.filter((f) => !base.functions[f.sig]).map((f) => f.sig);
    const rep = replaceProblems(base.functions, new Set(live.map((f) => f.sig))); // SECDEF-PENDING-REPLACE
    const gone = Object.keys(base.functions).filter((s) => !base.functions[s].pending_migration && !live.some((f) => f.sig === s) && !rep.done.has(s));
    const pend = Object.keys(base.functions).filter((s) => base.functions[s].pending_migration && !live.some((f) => f.sig === s) && !validReplace(base.functions, s));
    const pendRep = Object.keys(base.functions).filter((s) => !live.some((f) => f.sig === s) && validReplace(base.functions, s)).map((s) => `${s} replaces ${base.functions[s].replaces}`);
    if (pend.length) notes.push(`pending (migration not applied yet; subtracted from max): ${pend.join(', ')}`);
    if (pendRep.length) notes.push(`pending replace (migration not applied yet; net 0 while the replaced signature is live): ${pendRep.join(', ')}`);
    if (gone.length) notes.push(`dropped / renamed (remove from the allow-list, lower max): ${gone.join(', ')}`);
    notes.push(...rep.notes);
    assert(unknown.length === 0, `new SECURITY DEFINER function(s) — review against #54 and add to scripts/secdef/allowlist.json: ${unknown.join(', ')}`);
    assert(rep.fail.length === 0, `replace: ${rep.fail.join('\n        ')}`);
    return `${live.length} listed`;
  });

  await test('SR-2 no new client EXECUTE (anon / authenticated / PUBLIC) beyond the allow-list', async () => {
    const bad = [];
    for (const f of live) {
      const b = base.functions[f.sig];
      if (!b) continue;
      const now = clientOf(f);
      const extra = now.filter((g) => !b.client.includes(g));
      const lost = b.client.filter((g) => !now.includes(g));
      if (extra.length) bad.push(`${f.sig}: new EXECUTE for ${extra.join(', ')}`);
      if (lost.length) notes.push(`${f.sig}: EXECUTE revoked from ${lost.join(', ')} (tighten the allow-list)`);
    }
    assert(bad.length === 0, bad.join('\n        '));
    return `${live.filter((f) => clientOf(f).length).length} functions with client EXECUTE, all as listed`;
  });

  await test('SR-3 anon / PUBLIC EXECUTE on a callable function only with public_ok', async () => {
    const bad = live.filter((f) => !f.trg && (f.anon || f.pub) && !base.public_ok.includes(f.sig)).map((f) => `${f.sig}: ${f.pub ? 'PUBLIC' : 'anon'}`);
    assert(bad.length === 0, bad.join(', '));
    return `public_ok: ${base.public_ok.length}`;
  });

  // every function keeps the pinned search_path recorded in the allow-list (no function loses or loosens it); new
  // functions are reviewed under SR-1 and must use '' or 'public, pg_temp' (#54)
  await test('SR-4 search_path pinned and unchanged from the allow-list', async () => {
    const bad = live.filter((f) => f.sp === null || (base.functions[f.sig] && base.functions[f.sig].search_path !== f.sp)).map((f) => `${f.sig}: ${f.sp === null ? 'unpinned' : `${f.sp} (allow-list: ${base.functions[f.sig].search_path})`}`);
    assert(bad.length === 0, bad.join(', '));
    const other = live.filter((f) => !(f.sp === '""' || f.sp === 'public, pg_temp')).map((f) => `${f.sig}=${f.sp}`);
    return `${live.length} pinned${other.length ? `; recorded non-default: ${other.join(', ')}` : ''}`;
  });

  let sr5Counts = null;
  await test('SR-5 counts may only go down and equal max exactly (total, client-executable, anon-or-PUBLIC, per class)', async () => {
    const counts = liveCounts(live, base.functions);
    sr5Counts = counts;
    const eff = effectiveMax(base.max, base.functions, new Set(live.map((f) => f.sig)));
    const problems = sr5Problems(counts, eff.max);
    assert(problems.length === 0, problems.join(', '));
    return Object.entries(counts).map(([k, n]) => `${k} ${n}/${eff.max[k]}`).join(', ') + (eff.pending.length ? ` (max less ${eff.pending.length} pending: ${eff.pending.join(', ')})` : '');
  });

  await test('SR-5n negative controls: count above max → FAIL; max above count (undocumented +1) → FAIL; current → PASS', async () => {
    assert(sr5Counts, 'SR-5 produced no live counts');
    const cur = sr5Problems(sr5Counts, sr5Counts);
    const above = sr5Problems({ ...sr5Counts, total: sr5Counts.total + 1 }, sr5Counts);
    const slack = sr5Problems(sr5Counts, { ...sr5Counts, total: sr5Counts.total + 1 });
    const slackSvc = sr5Problems(sr5Counts, { ...sr5Counts, 'B-service': sr5Counts['B-service'] + 1 });
    assert(cur.length === 0, `current state flagged: ${cur.join(', ')}`);
    assert(above.length === 1 && /> max/.test(above[0]), `count above max not caught: ${above.join(', ')}`);
    assert(slack.length === 1 && /lower max in the allow-list/.test(slack[0]), `undocumented +1 on max total not caught: ${slack.join(', ')}`);
    assert(slackSvc.length === 1 && /lower max in the allow-list/.test(slackSvc[0]), `undocumented +1 on max B-service not caught: ${slackSvc.join(', ')}`);
    return 'above max FAIL · max total +1 FAIL · max B-service +1 FAIL · current PASS';
  });

  await test('SR-5p PENDING: a not-live pending entry is subtracted exactly; a live one is not; a pending entry without the max raise FAILS', async () => {
    const fns = { 'x()': { class: 'B-service', client: [], pending_migration: 'm.sql' }, 'y()': { class: 'B-service', client: [] } };
    const max = { total: 2, client_executable_callable: 0, anon_or_public: 0, A: 0, C: 0, 'B-trigger': 0, 'B-service': 2, 'B-internal': 0 };
    const before = effectiveMax(max, fns, new Set(['y()']));
    const after = effectiveMax(max, fns, new Set(['x()', 'y()']));
    assert(before.max.total === 1 && before.max['B-service'] === 1 && before.pending.length === 1, JSON.stringify(before));
    assert(after.max.total === 2 && after.max['B-service'] === 2 && after.pending.length === 0, JSON.stringify(after));
    const liveBefore = { total: 1, client_executable_callable: 0, anon_or_public: 0, A: 0, C: 0, 'B-trigger': 0, 'B-service': 1, 'B-internal': 0 };
    assert(sr5Problems(liveBefore, before.max).length === 0, 'pending subtraction not exact');
    const noRaise = effectiveMax({ ...max, total: 1, 'B-service': 1 }, fns, new Set(['y()']));
    assert(sr5Problems(liveBefore, noRaise.max).length === 2, 'a pending entry without its max raise must FAIL (live count above the effective max)');
    // SECDEF-PENDING-REPLACE (the 188 shape): max unchanged; before the apply net 0; both live / unknown replaced → SR-1 FAIL
    const rf = { 'n(a, b)': { class: 'A', client: ['authenticated'], pending_migration: 'm.sql', replaces: 'n(a)' }, 'n(a)': { class: 'A', client: ['authenticated'] } };
    const rmax = { total: 1, client_executable_callable: 1, anon_or_public: 0, A: 1, C: 0, 'B-trigger': 0, 'B-service': 0, 'B-internal': 0 };
    const rLive = { ...rmax };
    const rBefore = effectiveMax(rmax, rf, new Set(['n(a)']));
    assert(sr5Problems(rLive, rBefore.max).length === 0 && replaceProblems(rf, new Set(['n(a)'])).fail.length === 0, `replace before the apply not net 0: ${JSON.stringify(rBefore.max)}`);
    const { replaces: _r, ...asAdd } = rf['n(a, b)'];
    assert(sr5Problems(rLive, effectiveMax(rmax, { ...rf, 'n(a, b)': asAdd }, new Set(['n(a)'])).max).length === 3, 'a replace counted as an add must FAIL (the 188 red)');
    assert(replaceProblems(rf, new Set(['n(a)', 'n(a, b)'])).fail.length === 1, 'both signatures live after the apply must FAIL');
    assert(replaceProblems({ ...rf, 'n(a, b)': { ...rf['n(a, b)'], replaces: 'n(x)' } }, new Set(['n(a)'])).fail.length === 1, '"replaces" naming a signature outside the allow-list must FAIL');
    const pendingLive = Object.entries(base.functions).filter(([s, b]) => b.pending_migration && live.some((f) => f.sig === s)).map(([s]) => s);
    if (pendingLive.length) notes.push(`pending_migration on LIVE function(s) — the migration is applied, remove the marker: ${pendingLive.join(', ')}`);
    return 'subtraction exact before / none after the apply · missing raise FAIL · replace net 0 · replace-as-add FAIL · both live FAIL · unknown replaced FAIL';
  });

  for (const n of notes) console.log(`  NOTE  ${n}`);
  console.log(`\n#54 SECDEF ratchet: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}

module.exports = { effectiveMax, validReplace, replaceProblems, liveCounts, sr5Problems, clientOf };
if (require.main === module) main().catch((e) => { console.error('SUITE ERROR', e && e.code ? `error code ${e.code}` : String(e && e.message).slice(0, 200)); process.exit(1); });
