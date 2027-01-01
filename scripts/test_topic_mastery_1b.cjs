#!/usr/bin/env node
/**
 * TOPIC-MASTERY-1B (offline, class security) — owner decisions 1 Jan 2027 (docs/ops/TOPIC_MASTERY_1B_STEP0.md §8).
 *
 *  R-1..R-4  lib/mastery/rules.ts mirrors migration 197 EXACTLY (keys, defaults, ranges parsed out of the SQL, the 4
 *            cross-rules), accepts every boundary and refuses everything fn_topic_status would ignore.
 *  H-1..H-6  lib/mastery/topic-status.ts FAILS CLOSED (signed out / error / throw / bad shape / unknown value / missing
 *            id → "unknown", never a status), session client only, server-only, chunks of 200, cached per request,
 *            accuracy only for a rated status.
 *  U-1       StatusChip and TopicRail render nothing for "unknown".
 *  A-1..A-7  the editor's action: adaptive.configure (D4), rules checked, optimistic check, audit row FIRST and no change
 *            without it, a FAILED audit row when the save fails (D5), "Use defaults" turns the row off (never a delete),
 *            no write when nothing changes.
 *  P-1       the Settings page renders the panel, passes canEdit from adaptive.configure, and never writes by itself.
 *  NC        negative controls: each broken variant must be caught.
 *
 * No network, no database: the real TypeScript sources are transpiled and run against fakes.
 *   node scripts/test_topic_mastery_1b.cjs
 */
'use strict';
const { ROOT, read, loadTs, render, h, assert, mut } = require('./lib/ui0-harness.cjs');

const ID = 'TOPIC-MASTERY-1B';
const MIG = 'supabase/migrations/20261231000197_topic_mastery_status.sql';
const RULES = 'lib/mastery/rules.ts';
const HELPER = 'lib/mastery/topic-status.ts';
const ACTION = 'app/(site)/admin/system/mastery-actions.ts';
const PANEL = 'components/admin/settings/mastery-rules-panel.tsx';
const PAGE = 'app/(site)/admin/system/page.tsx';
const LOADER = 'lib/admin/topic-mastery-settings.ts';
void ROOT;

const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
/** every broken variant must make its check throw (an anchor that is gone counts as NOT caught) */
async function controls(cases) {
  const missed = [];
  for (const [name, fn] of cases) {
    try {
      await fn();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} broken variants caught`;
}
const quiet = async (fn) => {
  const orig = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
};

// ---------------------------------------------------------------- rules (R)
const SQL_NAME = { window: 'window_days', min: 'min_answers', block: 'trend_block', weak: 'weak_below', strong: 'strong_from', mastered: 'mastered_from', mastered_min: 'mastered_min_answers', delta: 'improving_delta', practice: 'practice_min', mock: 'mock_min', gap: 'revise_gap_days' };
function sqlRules() {
  const sql = read(MIG);
  const values = sql.slice(sql.indexOf('FROM (VALUES'), sql.indexOf('AS d(k, lo, hi)'));
  const ranges = {};
  for (const m of values.matchAll(/\('([a-z_]+)', (\d+), (\d+)\)/g)) ranges[m[1]] = [Number(m[2]), Number(m[3])];
  const defaults = {};
  for (const m of sql.matchAll(/\n\s+r_([a-z_]+)\s+integer := (\d+);/g)) if (SQL_NAME[m[1]]) defaults[SQL_NAME[m[1]]] = Number(m[2]);
  return { sql, ranges, defaults };
}
const loadRules = (over = {}) => loadTs(RULES, undefined, {}, over);

async function checkRulesParity(over = {}) {
  const { sql, ranges, defaults } = sqlRules();
  const r = loadRules(over);
  assert(Object.keys(ranges).length === 11 && Object.keys(defaults).length === 11, `197 parse: ${Object.keys(ranges).length} ranges, ${Object.keys(defaults).length} defaults`);
  assert(JSON.stringify([...r.RULE_KEYS].sort()) === JSON.stringify(Object.keys(ranges).sort()), 'RULE_KEYS ≠ 197 keys');
  for (const k of r.RULE_KEYS) {
    assert(JSON.stringify(r.RULE_RANGES[k]) === JSON.stringify(ranges[k]), `range ${k}: ${JSON.stringify(r.RULE_RANGES[k])} ≠ 197 ${JSON.stringify(ranges[k])}`);
    assert(r.DEFAULT_RULES[k] === defaults[k], `default ${k}: ${r.DEFAULT_RULES[k]} ≠ 197 ${defaults[k]}`);
  }
  for (const s of ["(v_cfg ->> 'weak_below')::integer < (v_cfg ->> 'strong_from')::integer", "(v_cfg ->> 'strong_from')::integer <= (v_cfg ->> 'mastered_from')::integer", "(v_cfg ->> 'min_answers')::integer >= 2 * (v_cfg ->> 'trend_block')::integer", "(v_cfg ->> 'mastered_min_answers')::integer >= (v_cfg ->> 'min_answers')::integer", "c.config_key = 'TOPIC_MASTERY_RULES' AND c.config_domain = 'GLOBAL' AND c.is_enabled"])
    assert(sql.includes(s), `197 no longer has: ${s}`);
  assert(r.TOPIC_MASTERY_RULES_KEY === 'TOPIC_MASTERY_RULES' && r.TOPIC_MASTERY_RULES_DOMAIN === 'GLOBAL', 'key / domain');
  return '11 keys, defaults and ranges equal 197';
}

async function checkRulesValidate(over = {}) {
  const r = loadRules(over);
  const D = r.DEFAULT_RULES;
  const ok = (v) => r.validateRules(v).ok;
  assert(ok({ ...D }), 'defaults refused');
  let n = 0;
  for (const k of r.RULE_KEYS) {
    const [lo, hi] = r.RULE_RANGES[k];
    // a boundary alone may break a cross-rule; test it on a base that keeps the cross-rules satisfiable
    const base = { ...D, weak_below: 1, strong_from: 2, mastered_from: 100, min_answers: 2, trend_block: 1, mastered_min_answers: 1000 };
    for (const v of [lo, hi]) {
      const c = { ...base, [k]: v };
      const cross = c.weak_below < c.strong_from && c.strong_from <= c.mastered_from && c.min_answers >= 2 * c.trend_block && c.mastered_min_answers >= c.min_answers;
      assert(ok(c) === cross, `${k}=${v} (boundary) → ${ok(c)}, expected ${cross}`);
    }
    for (const bad of [lo - 1, hi + 1, lo + 0.5, String(lo), null, undefined, -1, true]) {
      assert(!ok({ ...D, [k]: bad }), `${k}=${JSON.stringify(bad)} accepted`);
      n++;
    }
  }
  assert(!ok({ ...D, weak_below: 75, strong_from: 75 }), 'weak_below = strong_from accepted');
  assert(ok({ ...D, strong_from: 85, mastered_from: 85 }), 'strong_from = mastered_from refused');
  assert(!ok({ ...D, strong_from: 86, mastered_from: 85 }), 'strong_from > mastered_from accepted');
  assert(!ok({ ...D, min_answers: 9, trend_block: 5 }), 'min_answers < 2 × trend_block accepted');
  assert(ok({ ...D, min_answers: 10, trend_block: 5 }), 'min_answers = 2 × trend_block refused');
  assert(!ok({ ...D, mastered_min_answers: 9, min_answers: 10 }), 'mastered_min_answers < min_answers accepted');
  assert(!ok({ ...D, extra: 1 }), 'extra key accepted');
  for (const bad of [null, [], 'x', 5]) assert(!ok(bad), `${JSON.stringify(bad)} accepted`);
  // the form parser: digits only, 1–4 digits
  const f = r.rulesFromForm({ ...Object.fromEntries(r.RULE_KEYS.map((k) => [k, String(D[k])])), window_days: ' 90 ', min_answers: '1e1' });
  assert(f.window_days === 90 && f.min_answers === '1e1' && !ok(f), 'rulesFromForm');
  return `${n} bad values + 7 cross cases refused, every boundary right`;
}

async function checkRulesInForce(over = {}) {
  const r = loadRules(over);
  const D = r.DEFAULT_RULES;
  assert(r.rulesInForce(null).source === 'default', 'no row');
  assert(r.rulesInForce({ is_enabled: false, config_value: { ...D, window_days: 30 } }).source === 'default', 'disabled row in force');
  assert(r.rulesInForce({ is_enabled: true, config_value: { ...D, window_days: 3 } }).source === 'default', 'invalid row in force');
  const s = r.rulesInForce({ is_enabled: true, config_value: { ...D, window_days: 30, note: 'x' } });
  assert(s.source === 'setting' && s.rules.window_days === 30 && !('note' in s.rules), 'valid row (extra key ignored, as 197) not in force');
  return 'row / disabled / invalid / extra key as 197';
}

// ---------------------------------------------------------------- helper (H)
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
function loadHelper({ over = {}, rpc, clientThrows = false, memo } = {}) {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      return rpc(name, args);
    },
  };
  const cache = memo || ((fn) => fn);
  const m = loadTs(HELPER, undefined, {
    'server-only': {},
    react: { cache },
    '@/lib/supabase/server': {
      createServerSupabaseClient: async () => {
        if (clientThrows) throw new Error('no cookies');
        return client;
      },
      createAdminServerSupabaseClient: () => {
        throw new Error('ADMIN CLIENT USED');
      },
    },
  }, over);
  return { m, calls };
}
const topicRow = (id, o = {}) => ({ topic_id: id, status: 'weak', answered: 14, correct: 6, accuracy: 43, trend: 0, last_answered_at: null, steps: { learned: true, practiced: true, mocked: false, revised: false, mastered: false }, ...o });
const okAnswer = (topics) => ({ data: { success: true, code: 'OK', rules_source: 'default', rules: {}, topics }, error: null });

async function checkHelperFailClosed(over = {}) {
  const ids = [uuid(1), uuid(2), uuid(3)];
  const isUnknown = (v) => v && v.status === 'unknown' && v.steps === null && v.answered === null && v.accuracy === null;
  const allUnknown = (map, tag) => {
    assert(ids.every((id) => isUnknown(map.get(id))), `${tag}: not all unknown: ${JSON.stringify([...map.values()])}`);
  };
  await quiet(async () => {
    // the good answer first (so a helper that always says unknown fails too)
    let t = loadHelper({ over, rpc: () => okAnswer([topicRow(uuid(1)), topicRow(uuid(2), { status: 'not-enough-data', accuracy: 50 }), topicRow(uuid(3), { status: 'mastered', accuracy: 91, steps: { learned: null, practiced: true, mocked: null, revised: true, mastered: true } })]) });
    let map = await t.m.getTopicMastery(ids);
    assert(map.get(uuid(1)).status === 'weak' && map.get(uuid(1)).accuracy === 43 && map.get(uuid(1)).answered === 14, 'weak row');
    assert(map.get(uuid(1)).steps.practiced === true && map.get(uuid(1)).steps.mocked === false, 'steps');
    assert(map.get(uuid(2)).status === 'not-enough-data' && map.get(uuid(2)).accuracy === null, 'accuracy shown for not-enough-data (D2)');
    assert(map.get(uuid(3)).status === 'mastered' && map.get(uuid(3)).steps.learned === null, 'mastered row / null step kept');
    assert(t.calls.length === 1 && t.calls[0].name === 'fn_topic_status' && JSON.stringify(t.calls[0].args) === JSON.stringify({ p_topic_ids: ids }), `rpc call ${JSON.stringify(t.calls)}`);
    // every failure → unknown
    const cases = [
      ['NOT_SIGNED_IN', () => ({ data: { success: false, code: 'NOT_SIGNED_IN' }, error: null })],
      ['TOO_MANY_TOPICS', () => ({ data: { success: false, code: 'TOO_MANY_TOPICS' }, error: null })],
      ['db error', () => ({ data: null, error: { code: '42501', message: 'permission denied' } })],
      ['throws', () => { throw new Error('network'); }],
      ['null data', () => ({ data: null, error: null })],
      ['topics not array', () => ({ data: { success: true, code: 'OK', topics: {} }, error: null })],
      ['success true, code other', () => ({ data: { success: true, code: 'MAYBE', topics: [topicRow(uuid(1))] }, error: null })],
      ['unknown status value', () => okAnswer(ids.map((id) => topicRow(id, { status: 'great' })))],
      ['step not boolean', () => okAnswer(ids.map((id) => topicRow(id, { steps: { learned: 'yes', practiced: true, mocked: true, revised: true, mastered: false } })))],
      ['steps missing', () => okAnswer(ids.map((id) => topicRow(id, { steps: null })))],
      ['answered missing', () => okAnswer(ids.map((id) => topicRow(id, { answered: null })))],
      ['bad topic id', () => okAnswer(ids.map(() => topicRow('not-a-uuid')))],
      ['ids not returned', () => okAnswer([])],
      ['other ids only', () => okAnswer([topicRow(uuid(9))])],
    ];
    for (const [tag, rpc] of cases) allUnknown(await loadHelper({ over, rpc }).m.getTopicMastery(ids), tag);
    allUnknown(await loadHelper({ over, rpc: () => okAnswer([]), clientThrows: true }).m.getTopicMastery(ids), 'client throws');
    // one id missing: only that one is unknown
    t = loadHelper({ over, rpc: () => okAnswer([topicRow(uuid(1)), topicRow(uuid(3))]) });
    map = await t.m.getTopicMastery(ids);
    assert(map.get(uuid(1)).status === 'weak' && isUnknown(map.get(uuid(2))) && map.get(uuid(3)).status === 'weak', 'a missing id must be unknown alone');
  });
  return '14 failure kinds + thrown client → unknown; good answer parsed';
}

async function checkHelperShape(over = {}) {
  const src = over[HELPER] ?? read(HELPER);
  assert(/^import "server-only";/m.test(src), 'not server-only');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert(!/createAdminServerSupabaseClient|SUPABASE_SERVICE_ROLE|@supabase\/supabase-js/.test(code), 'helper uses the service-role client');
  assert(/import \{ createServerSupabaseClient \} from "@\/lib\/supabase\/server";/.test(src), 'session client import');
  const rpcs = [...src.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]);
  assert(rpcs.length === 1 && rpcs[0] === 'fn_topic_status', `rpc calls: ${rpcs}`);
  assert(/const readCached = cache\(readKey\);/.test(src), 'no per-request cache');
  assert(!/\bfrom\("/.test(src), 'helper reads a table directly');
  await quiet(async () => {
    // chunks of 200, invalid ids dropped, order-independent cache key
    const many = Array.from({ length: 250 }, (_, i) => uuid(i + 1));
    let t = loadHelper({ over, rpc: (n, a) => okAnswer(a.p_topic_ids.map((id) => topicRow(id))) });
    const map = await t.m.getTopicMastery([...many, 'x', null, 7, many[0].toUpperCase()]);
    assert(t.calls.length === 2 && t.calls[0].args.p_topic_ids.length === 200 && t.calls[1].args.p_topic_ids.length === 50, `chunks ${t.calls.map((c) => c.args.p_topic_ids.length)}`);
    assert(map.size === 250 && [...map.values()].every((v) => v.status === 'weak'), `map ${map.size}`);
    // cache: the same topics in another order → one call (memoising stub keyed by the helper's key)
    const seen = new Map();
    const memo = (fn) => (k) => (seen.has(k) ? seen.get(k) : (seen.set(k, fn(k)), seen.get(k)));
    t = loadHelper({ over, memo, rpc: (n, a) => okAnswer(a.p_topic_ids.map((id) => topicRow(id))) });
    await t.m.getTopicMastery([uuid(2), uuid(1)]);
    await t.m.getTopicMastery([uuid(1), uuid(2), uuid(1)]);
    assert(t.calls.length === 1, `cache key not stable: ${t.calls.length} calls`);
    // nothing asked → no call
    t = loadHelper({ over, rpc: () => okAnswer([]) });
    assert((await t.m.getTopicMastery([])).size === 0 && t.calls.length === 0, 'empty list called the database');
  });
  return 'server-only, session client, 1 rpc, chunks 200+50, stable cache key';
}

async function checkUiUnknown() {
  const chip = loadTs('components/student/status-chip.tsx');
  const rail = loadTs('components/student/topic-rail.tsx');
  assert(render(h(chip.StatusChip, { status: 'unknown' })) === '', 'StatusChip draws "unknown"');
  assert(render(h(rail.TopicRail, { steps: null })) === '', 'TopicRail draws null steps');
  assert(render(h(chip.StatusChip, { status: 'weak' })).includes('Weak'), 'StatusChip weak');
  return 'unknown → nothing drawn';
}

// ---------------------------------------------------------------- action (A)
function fakeDb(answer) {
  const log = [];
  return {
    log,
    from(table) {
      const st = { table, op: null, payload: null, filters: [] };
      const resolve = () => {
        log.push({ ...st, filters: [...st.filters] });
        return Promise.resolve(answer(st));
      };
      const b = {
        select() { if (!st.op) st.op = 'select'; st.returning = true; return b; },
        insert(p) { st.op = 'insert'; st.payload = p; return b; },
        update(p) { st.op = 'update'; st.payload = p; return b; },
        upsert(p) { st.op = 'upsert'; st.payload = p; return b; },
        delete() { st.op = 'delete'; return b; },
        eq(k, v) { st.filters.push([k, v]); return b; },
        in() { return b; },
        order() { return b; },
        limit() { return b; },
        maybeSingle() { return resolve(); },
        then(res, rej) { return resolve().then(res, rej); },
      };
      return b;
    },
  };
}
const T0 = '2027-01-01T10:00:00.000000+00:00';
function loadAction({ over = {}, deny = false, row = null, fail = {} } = {}) {
  const guardCalls = [];
  const revalidated = [];
  const db = fakeDb((st) => {
    if (st.table === 'premium_system_configs' && st.op === 'select') return fail.select ? { data: null, error: { code: 'XX000' } } : { data: row, error: null };
    if (st.table === 'admin_audit_logs' && st.op === 'insert') {
      const n = db.log.filter((x) => x.table === 'admin_audit_logs' && x.op === 'insert').length;
      return (n === 1 && fail.audit) || (n === 2 && fail.audit2) ? { error: { code: '42501' } } : { error: null };
    }
    if (st.table === 'premium_system_configs' && st.op === 'update') return fail.update ? { data: null, error: { code: '08006' } } : fail.zero ? { data: [], error: null } : { data: [{ config_key: 'TOPIC_MASTERY_RULES' }], error: null };
    if (st.table === 'premium_system_configs' && st.op === 'insert') return fail.insert23505 ? { error: { code: '23505' } } : { error: null };
    return { data: null, error: null };
  });
  const m = loadTs(ACTION, undefined, {
    'next/cache': { revalidatePath: (p) => revalidated.push(p) },
    '@/lib/auth/require-admin': {
      guardAdminAction: async (opts) => {
        guardCalls.push(opts);
        return deny ? { ok: false, success: false, error: 'FORBIDDEN', code: 'FORBIDDEN', message: 'no' } : { ok: true, isAdmin: true, userId: uuid(77), userEmail: 'admin@example.test', can: () => true };
      },
      actionFailure: (code, message) => ({ ok: false, success: false, error: code, code, message }),
    },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db, createServerSupabaseClient: async () => { throw new Error('session client in the admin action'); } },
  }, over);
  return { m, db, guardCalls, revalidated };
}
const fieldsOf = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]));
const ops = (db) => db.log.map((x) => `${x.table === 'admin_audit_logs' ? 'audit' : 'cfg'}.${x.op}`).join(' > ');
const audits = (db) => db.log.filter((x) => x.table === 'admin_audit_logs' && x.op === 'insert').map((x) => x.payload);

async function checkAction(over = {}) {
  const D = loadRules().DEFAULT_RULES;
  const edited = { ...D, window_days: 60 };
  await quiet(async () => {
    // A-1 permission + denial writes nothing
    let t = loadAction({ over, deny: true });
    let r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: null });
    assert(!r.ok && t.db.log.length === 0, 'denied call touched the database');
    assert(t.guardCalls.length === 1 && t.guardCalls[0].permission === 'adaptive.configure', `permission ${JSON.stringify(t.guardCalls)}`);
    // A-2 invalid values → nothing read or written
    t = loadAction({ over });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf({ ...edited, weak_below: 80 }), expectedUpdatedAt: null });
    assert(!r.ok && r.error === 'VALIDATION' && r.fieldErrors && r.fieldErrors.strong_from && t.db.log.length === 0, `invalid save: ${JSON.stringify(r)} / ${ops(t.db)}`);
    // A-3 optimistic check: the row moved → no write, no audit
    t = loadAction({ over, row: { config_value: D, is_enabled: true, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: '2026-12-31T00:00:00+00:00' });
    assert(!r.ok && ops(t.db) === 'cfg.select', `stale editor wrote: ${ops(t.db)}`);
    t = loadAction({ over, row: { config_value: D, is_enabled: true, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: null });
    assert(!r.ok && ops(t.db) === 'cfg.select', `"no row" editor overwrote an existing row: ${ops(t.db)}`);
    // A-4 first save (no row): audit FIRST, then insert; GLOBAL, enabled, exactly the 11 keys
    t = loadAction({ over });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: null });
    assert(r.ok && r.changed, `first save failed: ${JSON.stringify(r)}`);
    assert(ops(t.db) === 'cfg.select > audit.insert > cfg.insert', `order: ${ops(t.db)}`);
    const a = audits(t.db)[0];
    assert(a.action_type === 'TOPIC_MASTERY_RULES_UPDATE' && a.target_entity === 'premium_system_configs' && a.target_id === 'TOPIC_MASTERY_RULES' && a.actor_id === uuid(77), `audit row ${JSON.stringify(a)}`);
    assert(a.new_value.config_value.window_days === 60 && a.old_value.in_force === 'default', 'audit old / new');
    const ins = t.db.log[2].payload;
    assert(ins.config_domain === 'GLOBAL' && ins.config_key === 'TOPIC_MASTERY_RULES' && ins.is_enabled === true && JSON.stringify(Object.keys(ins.config_value).sort()) === JSON.stringify(Object.keys(D).sort()), `insert ${JSON.stringify(ins)}`);
    assert(t.revalidated.includes('/admin/system'), 'no revalidate');
    // A-5 audit fails → no change
    t = loadAction({ over, row: { config_value: D, is_enabled: true, updated_at: T0 }, fail: { audit: true } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: T0 });
    assert(!r.ok && ops(t.db) === 'cfg.select > audit.insert', `audit failure still wrote: ${ops(t.db)}`);
    // A-6 the save fails → a FAILED audit row (conflict and database error); update is guarded by updated_at
    for (const [tag, fail, reason] of [['zero rows', { zero: true }, 'CONFLICT'], ['db error', { update: true }, 'DB_ERROR 08006']]) {
      t = loadAction({ over, row: { config_value: D, is_enabled: true, updated_at: T0 }, fail });
      r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: T0 });
      assert(!r.ok && ops(t.db) === 'cfg.select > audit.insert > cfg.update > audit.insert', `${tag}: ${ops(t.db)}`);
      const f = audits(t.db)[1];
      assert(f.action_type === 'TOPIC_MASTERY_RULES_UPDATE_FAILED' && f.reason === reason, `${tag}: failed row ${JSON.stringify(f)}`);
      const upd = t.db.log[2];
      assert(upd.filters.some(([k, v]) => k === 'updated_at' && v === T0) && upd.filters.some(([k, v]) => k === 'config_key' && v === 'TOPIC_MASTERY_RULES'), `${tag}: update not guarded ${JSON.stringify(upd.filters)}`);
      assert(!t.revalidated.length, `${tag}: revalidated after a failure`);
    }
    t = loadAction({ over, fail: { insert23505: true } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: null });
    assert(!r.ok && audits(t.db)[1] && audits(t.db)[1].reason === 'CONFLICT', `race on first insert: ${ops(t.db)}`);
    // A-7 defaults: turns the row off (audited first), never deletes; no-ops write nothing
    t = loadAction({ over, row: { config_value: edited, is_enabled: true, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'defaults', expectedUpdatedAt: T0 });
    assert(r.ok && ops(t.db) === 'cfg.select > audit.insert > cfg.update', `defaults: ${ops(t.db)}`);
    assert(audits(t.db)[0].action_type === 'TOPIC_MASTERY_RULES_DEFAULTS' && t.db.log[2].payload.is_enabled === false, 'defaults payload');
    t = loadAction({ over, row: { config_value: edited, is_enabled: true, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: T0 });
    assert(r.ok && r.changed === false && ops(t.db) === 'cfg.select', `same rules wrote: ${ops(t.db)}`);
    t = loadAction({ over, row: { config_value: edited, is_enabled: false, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'defaults', expectedUpdatedAt: T0 });
    assert(r.ok && r.changed === false && ops(t.db) === 'cfg.select', `defaults on a disabled row wrote: ${ops(t.db)}`);
    t = loadAction({ over, row: { config_value: edited, is_enabled: false, updated_at: T0 } });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'save', fields: fieldsOf(edited), expectedUpdatedAt: T0 });
    assert(r.ok && r.changed && t.db.log[2].payload.is_enabled === true, 'saving the same values re-enables a disabled row');
    t = loadAction({ over });
    r = await t.m.saveTopicMasteryRulesAction({ mode: 'drop', expectedUpdatedAt: null });
    assert(!r.ok && t.db.log.length === 0, 'unknown mode reached the database');
  });
  const src = over[ACTION] ?? read(ACTION);
  assert(/^"use server";/.test(src), 'not a server action file');
  assert(!/\.delete\(|\.upsert\(/.test(src), 'action can delete / upsert');
  assert(!/\.rpc\(/.test(src), 'action calls an rpc');
  return 'guard, validation, optimistic check, audit first, FAILED row, defaults = off, no-op writes nothing';
}

// ---------------------------------------------------------------- page (P)
async function checkPage() {
  const page = read(PAGE);
  assert(page.includes('<MasteryRulesPanel') && page.includes('canEdit={ctx.can("adaptive.configure")}'), 'panel / canEdit');
  assert(page.includes('getTopicMasterySettings()') && page.includes('data-mastery-rules-error'), 'loader + error state');
  assert(!/\.(insert|update|upsert|delete)\(/.test(page), 'the page writes');
  const loader = read(LOADER);
  assert(/^import "server-only";/m.test(loader) && !/\.(insert|update|upsert|delete)\(/.test(loader) && !/actor_email/.test(loader), 'loader: server-only, read-only, no address');
  const panel = read(PANEL);
  assert(/^"use client";/.test(panel) && panel.includes('saveTopicMasteryRulesAction') && !/createAdminServerSupabaseClient|supabase/.test(panel), 'panel: client, action only');
  assert(!/#[0-9a-fA-F]{3,8}\b/.test(read('components/admin/settings/mastery-rules.module.css')), 'raw colour in the CSS module');
  // the panel renders (values, defaults, read-only without the permission)
  const stubs = { 'next/navigation': { useRouter: () => ({ refresh() {} }) }, '@/app/(site)/admin/system/mastery-actions': { saveTopicMasteryRulesAction: async () => ({ ok: true }) } };
  const P = loadTs(PANEL, undefined, stubs);
  const D = loadRules().DEFAULT_RULES;
  const html = render(h(P.MasteryRulesPanel, { rules: D, source: 'default', rowEnabled: false, updatedAt: null, lastChangedAt: null, canEdit: false }));
  assert(html.includes('Topic mastery rules') && html.includes('Defaults in force') && (html.match(/data-rule="/g) || []).length === 11, 'panel render');
  assert(!html.includes('Save rules') && html.includes('disabled'), 'read-only panel offers Save');
  const edit = render(h(P.MasteryRulesPanel, { rules: { ...D, window_days: 60 }, source: 'setting', rowEnabled: true, updatedAt: T0, lastChangedAt: T0, canEdit: true }));
  assert(edit.includes('Save rules') && edit.includes('Use defaults') && edit.includes('value="60"') && edit.includes('Saved rules in force'), 'editable panel');
  const invalid = render(h(P.MasteryRulesPanel, { rules: D, source: 'default', rowEnabled: true, updatedAt: T0, lastChangedAt: null, canEdit: true }));
  assert(invalid.includes('not valid'), 'invalid stored row not said');
  return 'panel wired (canEdit = adaptive.configure), page / loader never write, 11 fields';
}

(async () => {
  await test('R-1 rules mirror 197 (keys, defaults, ranges parsed from the SQL, cross-rules present)', () => checkRulesParity());
  await test('R-2 validateRules: every boundary, bad value and cross-rule as 197', () => checkRulesValidate());
  await test('R-3 rulesInForce: no row / off / invalid → defaults; valid → setting', () => checkRulesInForce());
  await test('H-1 helper fails closed (14 failure kinds, thrown client, one missing id)', () => checkHelperFailClosed());
  await test('H-2 helper: server-only, session client only, one rpc, chunks of 200, per-request cache', () => checkHelperShape());
  await test('U-1 StatusChip / TopicRail draw nothing for "unknown"', () => checkUiUnknown());
  await test('A-1..A-7 editor action: D4 permission, checks, optimistic lock, audit FIRST, FAILED row, defaults = off', () => checkAction());
  await test('P-1 Settings page: panel wired, read-only loader, no address', () => checkPage());

  const rs = read(RULES);
  const hs = read(HELPER);
  const as = read(ACTION);
  await test('NC negative controls (each broken variant caught)', () =>
    controls([
      ['range drift (window 7 → 1)', () => checkRulesParity({ [RULES]: mut(rs, 'window_days: [7, 365]', 'window_days: [1, 365]') })],
      ['default drift (mock_min 3 → 4)', () => checkRulesParity({ [RULES]: mut(rs, '  mock_min: 3,', '  mock_min: 4,') })],
      ['cross-rule dropped (min ≥ 2 × block)', () => checkRulesValidate({ [RULES]: mut(rs, 'if (!(out.min_answers >= 2 * out.trend_block)) errors.min_answers = "At least twice the trend block.";', '') })],
      ['fractions accepted', () => checkRulesValidate({ [RULES]: mut(rs, '!Number.isInteger(v) || ', '') })],
      ['disabled row in force', () => checkRulesInForce({ [RULES]: mut(rs, 'if (!row || !row.is_enabled) return', 'if (!row) return') })],
      ['error → fake "not-started"', () => checkHelperFailClosed({ [HELPER]: mut(hs, 'continue; // this chunk stays unknown', 'for (const id of chunk) out.set(id, { status: "not-started", steps: {}, answered: 0, accuracy: null }); continue;') })],
      ['NOT_SIGNED_IN trusted', () => checkHelperFailClosed({ [HELPER]: mut(hs, 'if (d.success !== true || d.code !== "OK") return', 'if (false) return') })],
      ['unknown status passed through', () => checkHelperFailClosed({ [HELPER]: mut(hs, ' || !(STATUSES as readonly string[]).includes(r.status)', '') })],
      ['accuracy for not-enough-data', () => checkHelperFailClosed({ [HELPER]: mut(hs, 'accuracy: RATED.has(status) ? acc : null', 'accuracy: acc') })],
      ['service-role client in the helper', () => checkHelperShape({ [HELPER]: mut(hs, 'import { createServerSupabaseClient } from "@/lib/supabase/server";', 'import { createServerSupabaseClient, createAdminServerSupabaseClient } from "@/lib/supabase/server";') })],
      ['no chunking', () => checkHelperShape({ [HELPER]: mut(hs, 'i += MAX_IDS_PER_CALL', 'i += 100000') })],
      ['cache removed', () => checkHelperShape({ [HELPER]: mut(hs, 'const readCached = cache(readKey);', 'const readCached = readKey;') })],
      ['wrong permission', () => checkAction({ [ACTION]: mut(as, 'guardAdminAction({ permission: "adaptive.configure" })', 'guardAdminAction({ permission: "system.view" })') })],
      ['no optimistic check', () => checkAction({ [ACTION]: mut(as, 'if ((row?.updated_at ?? null) !== expected) return actionFailure("VALIDATION", CONFLICT);', '') })],
      ['audit failure ignored', () => checkAction({ [ACTION]: mut(as, 'return actionFailure("DB_ERROR", FAILED);\n  }\n\n  const now', '}\n\n  const now') })],
      ['no FAILED audit row', () => checkAction({ [ACTION]: mut(as, 'action_type: ACTION_FAILED,', 'action_type: ACTION_UPDATE,') })],
      ['update not guarded by updated_at', () => checkAction({ [ACTION]: mut(as, '      .eq("updated_at", row.updated_at)\n', '') })],
      ['defaults deletes the row', () => checkAction({ [ACTION]: mut(as, 'const upd = await db\n      .from("premium_system_configs")', 'const del = await db.from("premium_system_configs").delete().eq("config_key", TOPIC_MASTERY_RULES_KEY);\n    void del;\n    const upd = await db\n      .from("premium_system_configs")') })],
    ]),
  );

  console.log('TOPIC-MASTERY-1B — topic status helper fails closed; the rules editor mirrors 197 and is audited first (owner 1 Jan 2027)');
  for (const l of results) console.log(l);
  const failed = results.filter((l) => l.startsWith('  FAIL')).length;
  console.log(`\n${ID}: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
