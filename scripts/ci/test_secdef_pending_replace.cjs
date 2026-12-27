#!/usr/bin/env node
/**
 * SECDEF-PENDING-REPLACE (owner, 2026-12-26) — offline test of the SECDEF-RATCHET replace model. No network, no database:
 * it requires the PURE functions of scripts/test_secdef_ratchet.cjs (the live part runs only as the main module) and feeds
 * them fake live-function lists built from scripts/secdef/allowlist.json.
 *   PR-1 unchanged for every entry WITHOUT "replaces": the new effectiveMax equals the old one (verbatim copy below) on
 *        today's allow-list, with every entry not live one at a time and all at once; liveCounts equals the old SR-5 counts
 *   PR-2 today's allow-list with a fake live list equal to it: SR-5 exact, no replace problem, no pending entry
 *   PR-3 the 188 scenario (DROP (boolean) + CREATE (boolean, jsonb), max unchanged): the OLD rule is red with the 188
 *        numbers (total / client / A one above max); the NEW rule is green before the apply and after it (the replaced
 *        entry is not a "lower max" drop after the apply)
 *   PR-4 "replaces" naming a signature outside the allow-list → FAIL (and the arithmetic falls back to a plain add);
 *        replaces itself / a pending entry / two entries replacing one / "replaces" without pending_migration → FAIL
 *   PR-5 both the old and the new signature live after the apply → SR-1 FAIL, and SR-5 is over max
 *   PR-6 a plain pending add still subtracts its share exactly as before (old = new, SR-5 exact before, none after)
 *   PR-7 the replaced signature already gone before the apply, the new one not live → SR-1 FAIL and SR-5 "lower max"; it
 *        is NOT treated as a plain add (that would absorb an unexplained drop into max and hide it)
 *   PR-8 a replace that changes class / grants (B-service → A authenticated) is exact before and after the apply
 *   PR-9 wiring: SR-1 asserts replaceProblems' FAIL lines, SR-5 uses liveCounts + effectiveMax + sr5Problems(counts,
 *        eff.max); the SEC-HARDEN-167 source pins still match; the gate still has 8 checks (live pin 8/8)
 *   N    negative controls: each broken variant is caught by the check named in it
 * Run: node scripts/ci/test_secdef_pending_replace.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const RATCHET_FILE = path.join(ROOT, 'scripts/test_secdef_ratchet.cjs');
const RATCHET_SRC = fs.readFileSync(RATCHET_FILE, 'utf8').replace(/\r\n/g, '\n');
const ALLOW = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/secdef/allowlist.json'), 'utf8'));
const R = require(RATCHET_FILE);

// ------------------------------------------------------------------ the OLD rules (verbatim from the ratchet before this change)
function oldEffectiveMax(max, functions, liveSigs) {
  const out = { ...max };
  const pending = Object.entries(functions).filter(([sig, b]) => b.pending_migration && !liveSigs.has(sig));
  for (const [, b] of pending) {
    out.total -= 1;
    if (b.class in out && b.class !== 'A' && b.class !== 'C') out[b.class] -= 1;
    if (b.client.length && (b.class === 'A' || b.class === 'C')) out[b.class] -= 1;
    if (b.client.length && b.class !== 'B-trigger') out.client_executable_callable -= 1;
    if (b.client.includes('anon') || b.client.includes('PUBLIC')) out.anon_or_public -= 1;
  }
  return { max: out, pending: pending.map(([sig, b]) => `${sig} (${b.pending_migration})`) };
}
const clientOf = (f) => [f.anon && 'anon', f.auth && 'authenticated', f.pub && 'PUBLIC'].filter(Boolean);
function oldCounts(live, base) {
  const cls = (f) => (base.functions[f.sig] || {}).class;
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

// ------------------------------------------------------------------ fakes
const clone = (o) => JSON.parse(JSON.stringify(o));
const row = (sig, b) => ({ sig, trg: b.class === 'B-trigger', sp: b.search_path, anon: b.client.includes('anon'), auth: b.client.includes('authenticated'), pub: b.client.includes('PUBLIC') });
const liveOf = (fns, sigs) => sigs.map((s) => row(s, fns[s]));
const sigsOf = (rows) => new Set(rows.map((f) => f.sig));
/** the whole SR-1 (replace part) + SR-5 decision for one allow-list and one fake live list, with either rule */
function decide(allow, live, rule = 'new') {
  const s = sigsOf(live);
  const eff = rule === 'old' ? oldEffectiveMax(allow.max, allow.functions, s) : R.effectiveMax(allow.max, allow.functions, s);
  const sr5 = R.sr5Problems(R.liveCounts(live, allow.functions), eff.max);
  const rep = rule === 'old' ? { fail: [], notes: [], done: new Set() } : R.replaceProblems(allow.functions, s);
  return { sr5, rep, eff, green: sr5.length === 0 && rep.fail.length === 0 };
}

const NEW188 = 'fn_request_account_deletion(p_understood boolean, p_survey jsonb)';
const OLD188 = 'fn_request_account_deletion(p_understood boolean)';
/** today's allow-list put back into its pre-188 shape: the old entry listed, the new one pending + replaces; max unchanged */
function allow188({ replaces = OLD188, withOld = true } = {}) {
  const a = clone(ALLOW);
  if (withOld) a.functions[OLD188] = { class: 'A', client: ['authenticated'], search_path: '""', reason: 'PRIVACY-1 181 (fake for the test)' };
  a.functions[NEW188] = { ...a.functions[NEW188], pending_migration: '20261226000188_onboard_fix_1_deletion.sql' };
  if (replaces !== undefined) a.functions[NEW188].replaces = replaces;
  return a;
}
const TODAY = Object.keys(ALLOW.functions);
const before188 = (a) => liveOf(a.functions, [...TODAY.filter((s) => s !== NEW188), OLD188]);
const after188 = (a) => liveOf(a.functions, TODAY);

// ------------------------------------------------------------------ checks (each returns a list of problems)
const checks = {
  'PR-1': (r = R) => {
    const p = [];
    const fns = ALLOW.functions;
    const variants = [[]].concat(TODAY.map((s) => [s]), [TODAY]);
    for (const notLive of variants) {
      const f = clone(fns);
      for (const s of notLive) f[s].pending_migration = 'm.sql';
      const live = new Set(TODAY.filter((s) => !notLive.includes(s)));
      const a = JSON.stringify(oldEffectiveMax(ALLOW.max, f, live));
      const b = JSON.stringify(r.effectiveMax(ALLOW.max, f, live));
      if (a !== b) { p.push(`effectiveMax differs with ${notLive.length} pending (${notLive.slice(0, 1).join('')}): ${a.slice(0, 200)} vs ${b.slice(0, 200)}`); break; }
    }
    const rows = liveOf(fns, TODAY);
    if (JSON.stringify(oldCounts(rows, ALLOW)) !== JSON.stringify(r.liveCounts(rows, fns))) p.push('liveCounts differs from the old SR-5 counts');
    return p;
  },
  'PR-2': () => {
    const p = [];
    const d = decide(ALLOW, liveOf(ALLOW.functions, TODAY));
    if (d.sr5.length) p.push(`today's allow-list vs a live list equal to it is not exact: ${d.sr5.join(', ')}`);
    if (d.rep.fail.length || d.rep.notes.length) p.push(`replace problems on today's allow-list: ${[...d.rep.fail, ...d.rep.notes].join(' | ')}`);
    if (d.eff.pending.length) p.push(`pending entries today: ${d.eff.pending.join(', ')}`);
    return p;
  },
  'PR-3': (r = R) => {
    const p = [];
    const a = allow188();
    const old = decide(a, before188(a), 'old');
    const want = [`total ${ALLOW.max.total} > max ${ALLOW.max.total - 1}`, `client_executable_callable ${ALLOW.max.client_executable_callable} > max ${ALLOW.max.client_executable_callable - 1}`, `A ${ALLOW.max.A} > max ${ALLOW.max.A - 1}`];
    if (JSON.stringify(old.sr5) !== JSON.stringify(want)) p.push(`old rule: expected the 188 red ${want.join(', ')}, got ${old.sr5.join(', ') || 'green'}`);
    const s = sigsOf(before188(a));
    const eff = r.effectiveMax(a.max, a.functions, s);
    const pre = r.sr5Problems(r.liveCounts(before188(a), a.functions), eff.max);
    const preRep = r.replaceProblems(a.functions, s);
    if (pre.length || preRep.fail.length) p.push(`new rule before the apply not green: ${[...pre, ...preRep.fail].join(', ')}`);
    if (!eff.pending.some((x) => x.includes(`replaces ${OLD188}`))) p.push('the SR-5 pending text does not name the replace');
    const sa = sigsOf(after188(a));
    const post = r.sr5Problems(r.liveCounts(after188(a), a.functions), r.effectiveMax(a.max, a.functions, sa).max);
    const postRep = r.replaceProblems(a.functions, sa);
    if (post.length || postRep.fail.length) p.push(`new rule after the apply not green: ${[...post, ...postRep.fail].join(', ')}`);
    if (!postRep.done.has(OLD188) || !postRep.notes.some((n) => n.includes('remove the replaced entry'))) p.push('after the apply: the replaced entry is not reported as done (it would read as a "lower max" drop)');
    return p;
  },
  'PR-4': (r = R) => {
    const p = [];
    const cases = [
      ['unknown signature', allow188({ replaces: 'fn_request_account_deletion(p_x text)' }), /not in the allow-list/],
      ['not a string', allow188({ replaces: 42 }), /not in the allow-list/],
      ['itself', allow188({ replaces: NEW188 }), /different, non-pending/],
    ];
    const pendOld = allow188(); pendOld.functions[OLD188].pending_migration = 'x.sql'; cases.push(['a pending entry', pendOld, /different, non-pending/]);
    const two = allow188(); two.functions['fn_two(p uuid)'] = { class: 'A', client: ['authenticated'], search_path: '""', pending_migration: 'm.sql', replaces: OLD188 }; cases.push(['two entries replace one', two, /another pending entry replaces it too/]);
    const noPend = allow188(); delete noPend.functions[NEW188].pending_migration; cases.push(['"replaces" without pending_migration', noPend, /without pending_migration/]);
    for (const [name, a, re] of cases) {
      const f = r.replaceProblems(a.functions, sigsOf(before188(a))).fail;
      if (!f.some((x) => re.test(x))) p.push(`${name}: not FAIL (${f.join(' | ') || 'no problem'})`);
    }
    // an invalid replace is a plain add in the arithmetic (never a free pass): the unknown case is red under SR-5 too
    const unk = allow188({ replaces: 'fn_request_account_deletion(p_x text)' });
    if (!decide(unk, before188(unk)).sr5.length) p.push('an unknown "replaces" was still netted to 0 in SR-5');
    return p;
  },
  'PR-5': (r = R) => {
    const p = [];
    const a = allow188();
    const both = liveOf(a.functions, [...TODAY, OLD188]);
    const f = r.replaceProblems(a.functions, sigsOf(both)).fail;
    if (!f.some((x) => /BOTH are live/.test(x))) p.push(`both live after the apply: not FAIL (${f.join(' | ') || 'no problem'})`);
    if (!decide(a, both).sr5.some((x) => /^total \d+ > max/.test(x))) p.push('both live: SR-5 total not over max');
    return p;
  },
  'PR-6': (r = R) => {
    const p = [];
    const a = clone(ALLOW);
    a.functions['fn_new_add(p uuid)'] = { class: 'A', client: ['authenticated'], search_path: '""', pending_migration: 'm.sql' };
    a.max = { ...a.max, total: a.max.total + 1, client_executable_callable: a.max.client_executable_callable + 1, A: a.max.A + 1 };
    const pre = liveOf(a.functions, TODAY);
    const s = sigsOf(pre);
    if (JSON.stringify(oldEffectiveMax(a.max, a.functions, s)) !== JSON.stringify(r.effectiveMax(a.max, a.functions, s))) p.push('a plain pending add is no longer subtracted exactly as before');
    if (decide(a, pre).sr5.length) p.push(`plain add before the apply not exact: ${decide(a, pre).sr5.join(', ')}`);
    const post = liveOf(a.functions, [...TODAY, 'fn_new_add(p uuid)']);
    if (decide(a, post).sr5.length) p.push(`plain add after the apply not exact: ${decide(a, post).sr5.join(', ')}`);
    const noRaise = { ...a, max: ALLOW.max };
    if (!decide(noRaise, pre).sr5.length) p.push('a plain add without its max raise is no longer red');
    return p;
  },
  'PR-7': (r = R) => {
    const p = [];
    const a = allow188();
    const neither = liveOf(a.functions, TODAY.filter((s) => s !== NEW188));
    const f = r.replaceProblems(a.functions, sigsOf(neither)).fail;
    if (!f.some((x) => /NEITHER is live/.test(x))) p.push(`neither live: not FAIL (${f.join(' | ') || 'no problem'})`);
    const sr5 = decide(a, neither).sr5;
    if (!sr5.some((x) => /^total \d+ < max \d+ — lower max/.test(x))) p.push(`neither live: SR-5 not "lower max" (${sr5.join(', ') || 'green'}) — treated as a plain add`);
    return p;
  },
  'PR-8': (r = R) => {
    const p = [];
    const fns = {
      'svc(a)': { class: 'B-service', client: [], search_path: '""' },
      'svc(a, b)': { class: 'A', client: ['authenticated'], search_path: '""', pending_migration: 'm.sql', replaces: 'svc(a)' },
      'k()': { class: 'B-trigger', client: [], search_path: '""' },
    };
    const max = { total: 2, client_executable_callable: 1, anon_or_public: 0, A: 1, C: 0, 'B-trigger': 1, 'B-service': 0, 'B-internal': 0 }; // after the apply
    for (const [when, sigs] of [['before', ['svc(a)', 'k()']], ['after', ['svc(a, b)', 'k()']]]) {
      const live = liveOf(fns, sigs);
      const got = r.sr5Problems(r.liveCounts(live, fns), r.effectiveMax(max, fns, sigsOf(live)).max);
      if (got.length || r.replaceProblems(fns, sigsOf(live)).fail.length) p.push(`class-changing replace ${when} the apply not exact: ${got.join(', ')}`);
    }
    return p;
  },
  'PR-9': (src = RATCHET_SRC) => {
    const p = [];
    const sr1 = src.slice(src.indexOf("await test('SR-1"), src.indexOf("await test('SR-2"));
    if (!/const rep = replaceProblems\(base\.functions, new Set\(live\.map\(\(f\) => f\.sig\)\)\)/.test(sr1) || !/assert\(rep\.fail\.length === 0,/.test(sr1)) p.push('SR-1 does not FAIL on replaceProblems');
    const sr5 = src.slice(src.indexOf("await test('SR-5 counts"), src.indexOf("await test('SR-5n"));
    if (!/const counts = liveCounts\(live, base\.functions\)/.test(sr5) || !/effectiveMax\(base\.max, base\.functions, new Set\(live\.map/.test(sr5) || !/sr5Problems\(counts, eff\.max\)/.test(sr5)) p.push('SR-5 does not use liveCounts + effectiveMax + sr5Problems(counts, eff.max)');
    // SEC-HARDEN-167 M-8 pins (scripts/test_security_hardening_167.cjs) must still match
    if (!/function effectiveMax\(max, functions, liveSigs\)/.test(src) || !/b\.pending_migration && !liveSigs\.has\(sig\)/.test(src) || !/SR-5p PENDING/.test(src)) p.push('a SEC-HARDEN-167 source pin no longer matches');
    const n = (src.match(/^ {2}await test\('/gm) || []).length;
    if (n !== 8) p.push(`the gate has ${n} checks, not 8 (live pin SECDEF-RATCHET 8/8)`);
    if (!/if \(require\.main === module\) main\(\)/.test(src)) p.push('the live part is not limited to the main module');
    return p;
  },
};

// ------------------------------------------------------------------ negative controls (each must be caught)
const broken = {
  // the old rule = "a replace counted as an add"
  oldRule: { ...R, effectiveMax: oldEffectiveMax, replaceProblems: () => ({ fail: [], notes: [], done: new Set() }) },
  // a replace netted even when it is not valid (no allow-list check)
  noValidity: { ...R, replaceProblems: (fns, s) => { const x = R.replaceProblems(fns, s); return { ...x, fail: x.fail.filter((l) => !/not in the allow-list|non-pending|replaces it too|without pending_migration/.test(l)) }; } },
  // both / neither not checked
  noLiveness: { ...R, replaceProblems: (fns, s) => { const x = R.replaceProblems(fns, s); return { ...x, fail: x.fail.filter((l) => !/BOTH|NEITHER/.test(l)) }; } },
  // the replaced share never added back (class change wrong) / added back for plain adds too
  noAddBack: { ...R, effectiveMax: (max, fns, s) => R.effectiveMax(max, Object.fromEntries(Object.entries(fns).map(([k, b]) => [k, (() => { const { replaces, ...o } = b; return o; })()])), s) },
  // a neither-live replace treated as a plain add (subtract only)
  neitherAsAdd: { ...R, effectiveMax: (max, fns, s) => { const e = R.effectiveMax(max, fns, s); const gone = Object.entries(fns).some(([k, b]) => b.replaces && !s.has(k) && !s.has(b.replaces)); return gone ? oldEffectiveMax(max, fns, s) : e; }, replaceProblems: (fns, s) => { const x = R.replaceProblems(fns, s); return { ...x, fail: x.fail.filter((l) => !/NEITHER/.test(l)) }; } },
};
const mut = (from, to) => { if (!RATCHET_SRC.includes(from)) throw new Error(`mutation anchor missing: ${from.slice(0, 60)}`); return RATCHET_SRC.replace(from, to); };
const controls = [
  ['N-1 a replace counted as an add (the old rule) → PR-3', () => checks['PR-3'](broken.oldRule).length > 0],
  ['N-2 "replaces" not checked against the allow-list → PR-4', () => checks['PR-4'](broken.noValidity).length > 0],
  ['N-3 both live after the apply not checked → PR-5', () => checks['PR-5'](broken.noLiveness).length > 0],
  ['N-4 the replaced share never added back → PR-3', () => checks['PR-3'](broken.noAddBack).length > 0],
  ['N-5 the replaced share never added back → PR-8 (class change)', () => checks['PR-8'](broken.noAddBack).length > 0],
  ['N-6 neither live treated as a plain add → PR-7', () => checks['PR-7'](broken.neitherAsAdd).length > 0],
  ['N-7 replace netting leaks into plain adds → PR-1', () => checks['PR-1']({ ...R, effectiveMax: (max, fns, s) => { const e = R.effectiveMax(max, fns, s); return { ...e, max: { ...e.max, total: e.max.total + (e.pending.length ? 1 : 0) } }; } }).length > 0],
  ['N-8 SR-1 no longer asserts the replace FAIL lines → PR-9', () => checks['PR-9'](mut("    assert(rep.fail.length === 0, `replace: ${rep.fail.join('\\n        ')}`);\n", '')).length > 0],
  ['N-9 SR-5 back on base.max → PR-9', () => checks['PR-9'](mut('sr5Problems(counts, eff.max)', 'sr5Problems(counts, base.max)')).length > 0],
  ['N-10 a ninth check added (live pin 8/8) → PR-9', () => checks['PR-9'](mut("  let sr5Counts = null;\n", "  let sr5Counts = null;\n  await test('SR-9 extra', async () => '');\n")).length > 0],
];

let passed = 0;
let failed = 0;
console.log('SECDEF-PENDING-REPLACE (offline)');
for (const [id, fn] of Object.entries(checks)) {
  let p;
  try { p = fn(); } catch (e) { p = [`crashed: ${e && e.message}`]; }
  if (p.length) { failed++; console.log(`  FAIL  ${id}\n        ${p.join('\n        ')}`); } else { passed++; console.log(`  PASS  ${id}`); }
}
for (const [name, fn] of controls) {
  let ok;
  try { ok = fn(); } catch (e) { ok = false; console.log(`        crashed: ${e && e.message}`); }
  const id = name.split(' ')[0];
  if (ok) { passed++; console.log(`  PASS  ${id} caught — ${name.slice(id.length + 1)}`); } else { failed++; console.log(`  FAIL  ${id} NOT caught — ${name.slice(id.length + 1)}`); }
}
console.log(`\nSECDEF-PENDING-REPLACE: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
