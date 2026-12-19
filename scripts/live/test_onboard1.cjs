#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * ONBOARD-1 Phase A (migration 177) — AS THE REAL ROLES, every write inside a rolled-back transaction
 * (withLiveTransaction → safeBegin). Two stub accounts (@example.invalid, created inside the transaction like
 * FEEDBACK-1 / ADMIN-QA-EXCLUDE) — nothing is persisted, no real account is touched.
 *   --pre           177 is NOT applied: each block first runs the migration inside its own transaction
 *   (none)          after apply: refuses unless 177 is APPLIED
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only. Adds the
 *                   exhaustive check of all 10 × 10,000 four-digit animal names.
 *   L-1 grants: fn_username_rule_check / fn_username_auto_pick / fn_username_report / fn_username_report_close /
 *       fn_admin_force_rename are SECURITY INVOKER, search_path '', EXECUTE service_role only (anon / authenticated
 *       42501); fn_save_onboarding + fn_set_username SECURITY DEFINER, authenticated only; username_reports unreadable
 *       for anon / authenticated (42501)
 *   L-2 rule parity: every case in scripts/onboard1-username-cases.cjs gives the same answer in SQL and in
 *       lib/profile/username.ts; 2,000 random names agree; every animal passes
 *   L-3 automatic names (D3): a new profile gets "<animal>_NNNN", username_changed_at NULL, an AUTO history row; 200
 *       picks all valid, distinct shape, outside the hold
 *   L-4 fn_set_username as the student: "." → INVALID_FORMAT; first change SET (free); second → TOO_SOON; a name the
 *       other account released 29 days ago → TAKEN, 31 days ago → SET is allowed for a fresh account (30-day hold, D4)
 *   L-5 force rename (service role): RENAMED → an animal name, username_must_change, FORCED history row with reason +
 *       actor; the student may then pick at once (no TOO_SOON) and the flag clears; a short reason → INVALID_INPUT
 *   L-6 reports: REPORTED, again → ALREADY_REPORTED, self → SELF, unknown → NOT_FOUND, bad reason → INVALID_INPUT;
 *       close → DISMISSED; a force rename marks open reports ACTIONED
 *   L-7 onboarding: language required, 'hinglish' refused; a live exam + a coming-soon slug → SAVED, main = the first
 *       pick, ONE goal (the live exam, rank 1), exam_slugs kept in order, qualification + state stored; 4 picks / a bad
 *       state / a bad slug → INVALID_INPUT; "Decide later" (no picks) → SAVED with main null; fn_get_my_onboarding
 *       returns the new fields; anon cannot execute
 * Run: node scripts/live/test_onboard1.cjs --local=54329 [--pre]   |   node scripts/live/test_onboard1.cjs [--pre]
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { CASES, ANIMALS } = require(path.join(ROOT, 'scripts/onboard1-username-cases.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261219000177_onboard_1.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');

function loadRules() {
  const out = ts.transpileModule(fs.readFileSync(path.join(ROOT, 'lib/profile/username.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', out)(require, mod, mod.exports);
  return mod.exports;
}
const U = loadRules();

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};

function client() {
  if (!LOCAL) return pgClient();
  if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  return c;
}

const ANIMAL_RX = /^(lion|eagle|elephant|owl|peacock|horse|rhino|dolphin|fox|butterfly)_\d{4,5}$/;

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const rows = (await c.query(s, p)).rows;
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const asUser = (uid, s, p) => run(s, p, 'authenticated', { sub: uid, role: 'authenticated', app_metadata: {} });
  const code = (r) => (r.ok ? r.rows[0]?.r?.code : `ERR ${r.code}`);
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  /** a stub account + its profile (the 177 trigger names it); @example.invalid, rolled back with the block */
  const stub = async (tag) => {
    const id = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'onb1-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated') returning id::text id`, [tag])).id;
    await q(`insert into public.user_profiles (id) values ($1) on conflict (id) do nothing`, [id]);
    return id;
  };
  const prof = (id) => one(`select username, username_changed_at, username_must_change, qualification, home_state, language_preference from public.user_profiles where id = $1`, [id]);

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);

    // ---------------- L-1 grants
    await block(async () => {
      const meta = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc
        from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('fn_username_rule_check', 'fn_username_auto_pick', 'fn_username_report', 'fn_username_report_close',
          'fn_admin_force_rename', 'fn_save_onboarding', 'fn_set_username')`);
      const by = Object.fromEntries(meta.map((m) => [m.n, m]));
      for (const n of ['fn_username_rule_check', 'fn_username_auto_pick', 'fn_username_report', 'fn_username_report_close', 'fn_admin_force_rename']) {
        const m = by[n];
        chk(`L-1 ${n}: INVOKER, search_path '', service_role only`, m && !m.d && String(m.cfg).includes('search_path=""') && m.svc && !m.auth && !m.anon, JSON.stringify(m));
      }
      chk(`L-1 fn_save_onboarding: one overload, DEFINER, authenticated only`, meta.filter((m) => m.n === 'fn_save_onboarding').length === 1 && by.fn_save_onboarding.d && by.fn_save_onboarding.auth && !by.fn_save_onboarding.anon && !by.fn_save_onboarding.svc, JSON.stringify(by.fn_save_onboarding));
      chk(`L-1 fn_set_username: DEFINER, authenticated, not anon`, by.fn_set_username.d && by.fn_set_username.auth && !by.fn_set_username.anon, JSON.stringify(by.fn_set_username));
      const sid = await stub('l1');
      const a = await run(`select count(*) from public.username_reports`, [], 'anon', { role: 'anon' });
      const b = await asUser(sid, `select count(*) from public.username_reports`);
      const r = await asUser(sid, `select public.fn_username_rule_check('navya') r`);
      chk('L-1 username_reports + rule check closed to clients (42501)', !a.ok && a.code === '42501' && !b.ok && b.code === '42501' && !r.ok && r.code === '42501', JSON.stringify({ a, b, r }));
    });

    // ---------------- L-2 rule parity
    await block(async () => {
      const names = CASES.map(([n]) => n);
      const rows = await svc(`select n, public.fn_username_rule_check(n) r from unnest($1::text[]) n`, [names]);
      const sql = new Map((rows.rows || []).map((x) => [x.n, x.r]));
      const diffs = CASES.filter(([n, want]) => sql.get(n) !== want || U.checkUsername(n) !== want).map(([n, want]) => `${n}: sql ${sql.get(n)} ts ${U.checkUsername(n)} want ${want}`);
      chk(`L-2 ${CASES.length} owner / rule cases: SQL = TS = expected`, rows.ok && diffs.length === 0, diffs.join(' | '));
      // 2,000 random names over a small alphabet that hits the blocked words often
      const parts = ['ssc', 'navy', 'veer', 'admin', 'shit', 'cock', 'peacock', 'badminton', 'rahul', 'priya', 'a', 'x', 'nta', '5', '1', '0', '7', '_', 'ish', 'ita', 'staff', 'porn', 'ima'];
      let seed = 177;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      const rand = [];
      while (rand.length < 2000) {
        let s = 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rnd() * 26)];
        const k = 1 + Math.floor(rnd() * 4);
        for (let i = 0; i < k; i++) s += parts[Math.floor(rnd() * parts.length)];
        rand.push(s.slice(0, 22));
      }
      const r2 = await svc(`select n, public.fn_username_rule_check(n) r from unnest($1::text[]) n`, [rand]);
      const mism = (r2.rows || []).filter((x) => x.r !== U.checkUsername(x.n)).map((x) => `${x.n}: sql ${x.r} ts ${U.checkUsername(x.n)}`);
      chk('L-2 2,000 random names: SQL = TS', r2.ok && r2.rows.length === 2000 && mism.length === 0, mism.slice(0, 10).join(' | '));
      const an = await svc(`select n, public.fn_username_rule_check(n) r from unnest($1::text[]) n`, [ANIMALS]);
      chk('L-2 every animal passes the full list (Q3)', an.ok && an.rows.every((x) => x.r === 'OK'), JSON.stringify(an.rows));
      if (LOCAL) {
        let total = 0;
        const bad = [];
        for (const a of ANIMALS) {
          const all = Array.from({ length: 10000 }, (_, i) => `${a}_${String(i).padStart(4, '0')}`);
          const r = await svc(`select n, public.fn_username_rule_check(n) r from unnest($1::text[]) n`, [all]);
          total += r.rows.length;
          for (const x of r.rows) if (x.r !== U.checkUsername(x.n)) bad.push(x.n);
        }
        chk(`L-2 (local) all ${total} four-digit animal names: SQL = TS`, total === 100000 && bad.length === 0, bad.slice(0, 10).join(' '));
      }
    });

    // ---------------- L-3 automatic names
    await block(async () => {
      const sid = await stub('l3');
      const p = await prof(sid);
      const [h] = await q(`select kind, released_at from public.username_history where user_id = $1`, [sid]);
      chk('L-3 a new profile gets an animal name, changed_at NULL, an AUTO history row', ANIMAL_RX.test(p.username) && p.username_changed_at === null && h && h.kind === 'AUTO' && h.released_at === null, JSON.stringify({ p, h }));
      const picks = await svc(`select public.fn_username_auto_pick() r from generate_series(1, 200)`);
      const names = (picks.rows || []).map((x) => x.r);
      chk('L-3 200 automatic picks: animal + 4–5 digits, all pass the rules', picks.ok && names.length === 200 && names.every((n) => ANIMAL_RX.test(n) && U.checkUsername(n) === 'OK'), names.filter((n) => !ANIMAL_RX.test(n) || U.checkUsername(n) !== 'OK').join(' '));
    });

    // ---------------- L-4 fn_set_username
    await block(async () => {
      const a = await stub('l4a');
      const b = await stub('l4b');
      const tag = Math.random().toString(36).slice(2, 7).replace(/[^a-z]/g, 'q');
      const set = (uid, n) => asUser(uid, `select public.fn_set_username($1) r`, [n]).then(code);
      chk('L-4 "." refused (INVALID_FORMAT)', (await set(a, `qa.${tag}`)) === 'INVALID_FORMAT');
      chk('L-4 an impersonation name refused (NOT_ALLOWED)', (await set(a, 'veer_official')) === 'NOT_ALLOWED');
      chk('L-4 the first change is free (SET)', (await set(a, `qa_${tag}_one`)) === 'SET');
      chk('L-4 a second change within 30 days → TOO_SOON', (await set(a, `qa_${tag}_two`)) === 'TOO_SOON');
      // the hold: b releases a name (history row), backdated 29 / 31 days
      const held = `qa_${tag}_held`;
      await q(`update public.username_history set released_at = now() where user_id = $1 and released_at is null`, [b]);
      await q(`insert into public.username_history (user_id, username, kind, released_at) values ($1, $2, 'USER', now() - interval '29 days')`, [b, held]);
      const c2 = await stub('l4c');
      chk('L-4 a name released 29 days ago → TAKEN (30-day hold, D4)', (await set(c2, held)) === 'TAKEN');
      await q(`update public.username_history set released_at = now() - interval '31 days' where user_id = $1 and username = $2`, [b, held]);
      chk('L-4 … 31 days ago → SET', (await set(c2, held)) === 'SET');
    });

    // ---------------- L-5 force rename + L-6 reports
    await block(async () => {
      const student = await stub('l5s');
      const reporter = await stub('l5r');
      const actor = await stub('l5a');
      const tag = Math.random().toString(36).slice(2, 7).replace(/[^a-z]/g, 'q');
      await asUser(student, `select public.fn_set_username($1) r`, [`qa_${tag}_bad`]);
      const name = (await prof(student)).username;
      const rep = (by, n, reason = 'ABUSIVE') => svc(`select public.fn_username_report($1, $2, $3, null) r`, [by, n, reason]).then(code);
      chk('L-6 report → REPORTED', (await rep(reporter, `@${name}`)) === 'REPORTED');
      chk('L-6 again → ALREADY_REPORTED', (await rep(reporter, name)) === 'ALREADY_REPORTED');
      chk('L-6 self → SELF', (await rep(student, name)) === 'SELF');
      chk('L-6 unknown → NOT_FOUND', (await rep(reporter, `qa_${tag}_nobody`)) === 'NOT_FOUND');
      chk('L-6 bad reason → INVALID_INPUT', (await rep(reporter, name, 'RUDE')) === 'INVALID_INPUT');
      const other = await stub('l6o');
      await rep(other, name, 'IMPERSONATION');
      const [r1] = await q(`select id from public.username_reports where reporter_id = $1`, [other]);
      const close = await svc(`select public.fn_username_report_close($1, $2, 'not abusive') r`, [r1.id, actor]).then(code);
      chk('L-6 close → DISMISSED', close === 'DISMISSED');
      chk('L-5 a short reason → INVALID_INPUT', (await svc(`select public.fn_admin_force_rename($1, $2, 'x') r`, [student, actor]).then(code)) === 'INVALID_INPUT');
      chk('L-5 force rename → RENAMED', (await svc(`select public.fn_admin_force_rename($1, $2, 'abusive username') r`, [student, actor]).then(code)) === 'RENAMED');
      const p = await prof(student);
      const [h] = await q(`select kind, reason, actor_id::text actor from public.username_history where user_id = $1 and released_at is null`, [student]);
      const [rs] = await q(`select status, reviewed_by::text by from public.username_reports where reporter_id = $1`, [reporter]);
      chk('L-5 animal name + must_change + FORCED row (reason, actor) + open report ACTIONED', ANIMAL_RX.test(p.username) && p.username_must_change === true && h.kind === 'FORCED' && h.reason === 'abusive username' && h.actor === actor && rs.status === 'ACTIONED' && rs.by === actor, JSON.stringify({ p, h, rs }));
      const again = await asUser(student, `select public.fn_set_username($1) r`, [`qa_${tag}_new`]).then(code);
      const p2 = await prof(student);
      chk('L-5 the student picks at once (SET, no TOO_SOON) and the flag clears', again === 'SET' && p2.username_must_change === false, JSON.stringify({ again, p2 }));
    });

    // ---------------- L-7 onboarding
    await block(async () => {
      const sid = await stub('l7');
      const [live] = await q(`select e.slug, e.id::text id from public.exams e where e.is_active and e.slug not like 'qa-%' and exists (select 1 from public.exam_cycles c where c.exam_id = e.id) order by e.slug limit 1`);
      if (!live) throw new Error('no live (non-QA) exam with a cycle'); // CI-DB-SHARD-BUDGET: never the QA exam row (db shard locks it)
      const save = (args) => asUser(sid, `select public.fn_save_onboarding($1, $2::text[], $3::uuid[], $4, $5) r`, args);
      chk('L-7 language required', (await save([null, null, null, null, null]).then(code)) === 'INVALID_INPUT');
      chk('L-7 hinglish refused (D1)', (await save(['hinglish', null, null, null, null]).then(code)) === 'INVALID_INPUT');
      chk('L-7 4 picks refused', (await save(['en', ['a-1', 'b-1', 'c-1', 'd-1'], null, null, null]).then(code)) === 'INVALID_INPUT');
      chk('L-7 bad slug refused', (await save(['en', ['Bad Slug'], null, null, null]).then(code)) === 'INVALID_INPUT');
      chk('L-7 bad state refused', (await save(['en', null, null, '12th', 'XX']).then(code)) === 'INVALID_INPUT');
      chk('L-7 bad qualification refused', (await save(['en', null, null, 'phd', 'UP']).then(code)) === 'INVALID_INPUT');
      const r = await save(['hi', [live.slug, 'qa-coming-soon-177'], null, '12th', 'UP']);
      const res = r.ok ? r.rows[0].r : null;
      const goals = await q(`select exam_id::text e, priority_rank k from public.user_exam_goals where user_id = $1 and is_active`, [sid]);
      const [ob] = await q(`select exam_slugs, completed_at from public.user_onboarding where user_id = $1`, [sid]);
      const p = await prof(sid);
      chk('L-7 live + coming soon → SAVED, main = first pick, ONE goal (rank 1), picks kept, profile fields stored',
        res && res.code === 'SAVED' && res.main_exam_slug === live.slug && goals.length === 1 && goals[0].e === live.id && goals[0].k === 1 &&
        JSON.stringify(ob.exam_slugs) === JSON.stringify([live.slug, 'qa-coming-soon-177']) && ob.completed_at && p.qualification === '12th' && p.home_state === 'UP' && p.language_preference === 'hi',
        JSON.stringify({ res, goals, ob, p }));
      const g = await asUser(sid, `select public.fn_get_my_onboarding() r`);
      const gr = g.ok ? g.rows[0].r : {};
      chk('L-7 fn_get_my_onboarding returns the new fields (picks, goal slugs, qualification, state, username)', gr.qualification === '12th' && gr.home_state === 'UP' && Array.isArray(gr.exam_slugs) && gr.exam_slugs[0] === live.slug && Array.isArray(gr.goal_exam_slugs) && gr.goal_exam_slugs.length === 1 && gr.goal_exam_slugs[0] === live.slug && ANIMAL_RX.test(gr.username || ''), JSON.stringify(gr));
      const later = await save(['en', [], null, null, null]);
      const lr = later.ok ? later.rows[0].r : null;
      const [ob2] = await q(`select exam_slugs from public.user_onboarding where user_id = $1`, [sid]);
      const p2 = await prof(sid);
      chk('L-7 "Decide later" → SAVED, main null, picks empty, qualification kept', lr && lr.code === 'SAVED' && lr.main_exam_slug === null && JSON.stringify(ob2.exam_slugs) === '[]' && p2.qualification === '12th', JSON.stringify({ lr, ob2, p2 }));
      const an = await run(`select public.fn_save_onboarding('en') r`, [], 'anon', { role: 'anon' });
      chk('L-7 anon cannot execute (42501)', !an.ok && an.code === '42501', JSON.stringify(an));
    });
  } catch (e) {
    ok = false;
    console.log(`FAIL ONBOARD-1-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`ONBOARD-1-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 177 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
