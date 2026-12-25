#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * ONBOARD-1 Phase C (migration 183) — AS THE REAL ROLES, every write inside a rolled-back transaction
 * (withLiveTransaction → safeBegin). Two stub accounts (@example.invalid, created inside the transaction like
 * ONBOARD-1-LIVE) — nothing is persisted, no real account is touched.
 *   --pre           183 is NOT applied: each block first runs the migration inside its own transaction
 *   (none)          after apply: refuses unless 183 is APPLIED
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   C-1 grants (owner-approved, exactly): fn_save_study_plan SECURITY DEFINER, search_path '', ONE overload, EXECUTE
 *       authenticated only (anon + service_role 42501); the columns authenticated may UPDATE on user_profiles are
 *       EXACTLY the F8 five + qualification, home_state, avatar_choice; anon none; user_onboarding has no client
 *       INSERT / UPDATE / DELETE
 *   C-2 profile columns as the student: own qualification / state / animal saved and cleared; another student's row is
 *       untouched (0 rows, RLS); 'tiger', a bad qualification, a bad state → 23514; username, username_must_change,
 *       profile_public, adult_confirmed_at → 42501
 *   C-3 fn_save_study_plan refusals (nothing written): no caller → AUTH_REQUIRED; minutes 15 / 45 / 0 / 121 →
 *       daily_minutes; NULL / array / string → own_exam_dates; 4 keys; a key that is not a pick → NOT_PICKED; a number,
 *       "2027/01/01", 30 Feb → NOT_A_DATE; yesterday, today + 3 years + 1 day → OUT_OF_RANGE (today = India time)
 *   C-4 fn_save_study_plan saves: 120 + today → SAVED; today + 3 years (the edge) → SAVED; NULL minutes keeps 120; {}
 *       clears the dates; the other student's row unchanged; fn_get_my_onboarding returns own_exam_dates + avatar_choice
 *   C-5 the table defends itself (service role): 4 keys / an array / 45 minutes → 23514; 120 minutes accepted
 *   ONBOARD-FIX-1 Part B (PROPOSED re-pin, owner approval by name): once 187 is APPLIED (ledger) the minutes rule is
 *       10–600 in 5-minute steps, so C-3 refuses 5 / 12 / 0 / 605 and C-5 refuses 7 / 605 (15 and 45 become valid)
 * Run: node scripts/live/test_onboard1_c.cjs --local=54335 [--pre]   |   node scripts/live/test_onboard1_c.cjs [--pre]
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261221000183_onboard_1_c.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
/** F8 (096) gave these five; 183 adds the three owner-approved ones — any other client-writable column is a FAIL */
const WRITABLE = ['avatar_choice', 'avatar_url', 'full_name', 'home_state', 'language_preference', 'phone', 'qualification', 'updated_at'];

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
      const res = await c.query(s, p);
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows: res.rows, n: res.rowCount };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const asUser = (uid, s, p) => run(s, p, 'authenticated', { sub: uid, role: 'authenticated', app_metadata: {} });
  const res = (r) => (r.ok ? r.rows[0]?.r : { code: `ERR ${r.code}` });
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  const stub = async (tag) => {
    const id = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'onb1c-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated') returning id::text id`, [tag])).id;
    await q(`insert into public.user_profiles (id) values ($1) on conflict (id) do nothing`, [id]);
    return id;
  };
  const liveExams = () => q(`select e.slug from public.exams e where e.is_active and e.slug not like 'qa-%' and exists (select 1 from public.exam_cycles c where c.exam_id = e.id) order by e.slug limit 2`);
  /** the student's picks: one live exam + one coming-soon slug (fn_save_onboarding, as the student) */
  const pick = async (uid, slugs) => {
    const r = await asUser(uid, `select public.fn_save_onboarding('en', $1::text[], null, null, null) r`, [slugs]);
    if (res(r)?.code !== 'SAVED') throw new Error(`picks not saved: ${JSON.stringify(r)}`);
  };
  const row = (uid) => one(`select daily_minutes, own_exam_dates, updated_at from public.user_onboarding where user_id = $1`, [uid]);

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);
    const R187 = (await q(`select count(*)::int n from public.schema_migration_ledger where filename = '20261226000187_onboard_fix_1_profile.sql' and status = 'APPLIED'`))[0].n > 0;
    const BAD_MINUTES = R187 ? [5, 12, 0, 605] : [15, 45, 0, 121];
    const BAD_TABLE_MINUTES = R187 ? [7, 605] : [45];
    const D = await one(`select (now() at time zone 'Asia/Kolkata')::date::text today,
        ((now() at time zone 'Asia/Kolkata')::date - 1)::text yesterday,
        ((now() at time zone 'Asia/Kolkata')::date + interval '3 years')::date::text edge,
        (((now() at time zone 'Asia/Kolkata')::date + interval '3 years')::date + 1)::text past_edge,
        (extract(year from now() at time zone 'Asia/Kolkata')::int + 1)::text || '-02-30' feb30`);

    // ---------------- C-1 grants
    await block(async () => {
      const fns = await q(`select p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_save_study_plan'`);
      chk('C-1 fn_save_study_plan: one overload, DEFINER, search_path "", authenticated only',
        fns.length === 1 && fns[0].d && JSON.stringify(fns[0].cfg) === '["search_path=\\"\\""]' && fns[0].a === 'p_daily_minutes integer, p_own_exam_dates jsonb' && fns[0].auth && !fns[0].anon && !fns[0].svc, JSON.stringify(fns));
      const cols = await q(`select a.attname n, has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') au, has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE') an
        from pg_attribute a where a.attrelid = 'public.user_profiles'::regclass and a.attnum > 0 and not a.attisdropped order by a.attname`);
      const au = cols.filter((x) => x.au).map((x) => x.n);
      chk('C-1 user_profiles: authenticated may UPDATE exactly the F8 five + qualification, home_state, avatar_choice; anon none',
        JSON.stringify(au) === JSON.stringify(WRITABLE) && !cols.some((x) => x.an), JSON.stringify({ au, anon: cols.filter((x) => x.an).map((x) => x.n) }));
      const t = await one(`select has_table_privilege('authenticated', 'public.user_onboarding', 'INSERT') i, has_table_privilege('authenticated', 'public.user_onboarding', 'UPDATE') u,
          has_table_privilege('authenticated', 'public.user_onboarding', 'DELETE') d, has_column_privilege('authenticated', 'public.user_onboarding', 'own_exam_dates', 'UPDATE') c`);
      chk('C-1 user_onboarding: no client INSERT / UPDATE / DELETE', !t.i && !t.u && !t.d && !t.c, JSON.stringify(t));
      const s = await svc(`select public.fn_save_study_plan(60, '{}'::jsonb) r`);
      const a = await run(`select public.fn_save_study_plan(60, '{}'::jsonb) r`, [], 'anon', { role: 'anon' });
      chk('C-1 anon + service_role cannot execute (42501)', !s.ok && s.code === '42501' && !a.ok && a.code === '42501', JSON.stringify({ s, a }));
    });

    // ---------------- C-2 profile columns as the student
    await block(async () => {
      const me = await stub('c2a');
      const other = await stub('c2b');
      const set = (uid, col, v, who = uid) => asUser(uid, `update public.user_profiles set ${col} = $1, updated_at = now() where id = $2`, [v, who]);
      const p = (id) => one(`select qualification, home_state, avatar_choice from public.user_profiles where id = $1`, [id]);
      const w = [await set(me, 'qualification', 'graduate'), await set(me, 'home_state', 'UP'), await set(me, 'avatar_choice', 'eagle')];
      const p1 = await p(me);
      chk('C-2 own qualification / state / animal saved', w.every((r) => r.ok && r.n === 1) && p1.qualification === 'graduate' && p1.home_state === 'UP' && p1.avatar_choice === 'eagle', JSON.stringify({ w, p1 }));
      const clr = await asUser(me, `update public.user_profiles set qualification = null, home_state = null, updated_at = now() where id = $1`, [me]);
      const p2 = await p(me);
      chk('C-2 "Clear these answers" → both NULL, the animal kept', clr.ok && clr.n === 1 && p2.qualification === null && p2.home_state === null && p2.avatar_choice === 'eagle', JSON.stringify({ clr, p2 }));
      const x = await set(me, 'avatar_choice', 'lion', other);
      const po = await p(other);
      chk('C-2 another student\'s row untouched (0 rows, RLS)', x.ok && x.n === 0 && po.avatar_choice === null, JSON.stringify({ x, po }));
      const bad = [await set(me, 'avatar_choice', 'tiger'), await set(me, 'qualification', 'phd'), await set(me, 'home_state', 'XX')];
      chk('C-2 tiger (Veer\'s) / a bad qualification / a bad state → 23514', bad.every((r) => !r.ok && r.code === '23514'), JSON.stringify(bad));
      const deny = [await set(me, 'username', 'zz_c2_name'), await set(me, 'username_must_change', true), await set(me, 'profile_public', true), await set(me, 'adult_confirmed_at', new Date().toISOString())];
      chk('C-2 username / username_must_change / profile_public / adult_confirmed_at stay closed (42501)', deny.every((r) => !r.ok && r.code === '42501'), JSON.stringify(deny));
    });

    // ---------------- C-3 fn_save_study_plan refusals
    await block(async () => {
      const me = await stub('c3');
      const [live, live2] = await liveExams();
      if (!live || !live2) throw new Error('fewer than 2 live (non-QA) exams with a cycle');
      await pick(me, [live.slug, 'qa-coming-soon-183']);
      const before = await row(me);
      const save = (m, d) => asUser(me, `select public.fn_save_study_plan($1, $2::jsonb) r`, [m, d === undefined ? '{}' : d]);
      const nobody = res(await run(`select public.fn_save_study_plan(60, '{}'::jsonb) r`, [], 'authenticated', { role: 'authenticated' }));
      chk('C-3 no caller → AUTH_REQUIRED', nobody.code === 'AUTH_REQUIRED', JSON.stringify(nobody));
      for (const m of BAD_MINUTES) {
        const r = res(await save(m));
        chk(`C-3 ${m} minutes → INVALID_INPUT daily_minutes`, r.code === 'INVALID_INPUT' && r.field === 'daily_minutes', JSON.stringify(r));
      }
      for (const [name, d] of [['NULL', null], ['an array', '[]'], ['a string', '"2027-01-01"']]) {
        const r = res(await save(60, d));
        chk(`C-3 ${name} → INVALID_INPUT own_exam_dates`, r.code === 'INVALID_INPUT' && r.field === 'own_exam_dates', JSON.stringify(r));
      }
      const four = JSON.stringify({ [live.slug]: D.today, 'qa-coming-soon-183': D.today, a: D.today, b: D.today });
      const r4 = res(await save(60, four));
      chk('C-3 4 keys → INVALID_INPUT', r4.code === 'INVALID_INPUT' && r4.field === 'own_exam_dates' && !r4.reason, JSON.stringify(r4));
      const rp = res(await save(60, JSON.stringify({ [live2.slug]: D.today })));
      chk('C-3 a key that is not one of the student\'s picks → NOT_PICKED', rp.code === 'INVALID_INPUT' && rp.reason === 'NOT_PICKED', JSON.stringify(rp));
      for (const [name, v] of [['a number', 20270101], ['"YYYY/MM/DD"', D.today.replace(/-/g, '/')], ['30 February', D.feb30]]) {
        const r = res(await save(60, JSON.stringify({ 'qa-coming-soon-183': v })));
        chk(`C-3 ${name} → NOT_A_DATE`, r.code === 'INVALID_INPUT' && r.reason === 'NOT_A_DATE', JSON.stringify(r));
      }
      for (const [name, v] of [['yesterday', D.yesterday], ['today + 3 years + 1 day', D.past_edge]]) {
        const r = res(await save(60, JSON.stringify({ 'qa-coming-soon-183': v })));
        chk(`C-3 ${name} → OUT_OF_RANGE`, r.code === 'INVALID_INPUT' && r.reason === 'OUT_OF_RANGE', JSON.stringify(r));
      }
      const after = await row(me);
      chk('C-3 nothing written by any refusal', JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before, after }));
    });

    // ---------------- C-4 fn_save_study_plan saves
    await block(async () => {
      const me = await stub('c4a');
      const other = await stub('c4b');
      const [live] = await liveExams();
      await pick(me, [live.slug, 'qa-coming-soon-183']);
      await pick(other, [live.slug]);
      const otherBefore = await row(other);
      const save = (m, d) => asUser(me, `select public.fn_save_study_plan($1, $2::jsonb) r`, [m, d]).then(res);
      const s1 = await save(120, JSON.stringify({ 'qa-coming-soon-183': D.today }));
      const r1 = await row(me);
      chk('C-4 120 minutes + today → SAVED', s1.code === 'SAVED' && r1.daily_minutes === 120 && r1.own_exam_dates['qa-coming-soon-183'] === D.today, JSON.stringify({ s1, r1 }));
      const s2 = await save(null, JSON.stringify({ 'qa-coming-soon-183': D.edge, [live.slug]: D.today }));
      const r2 = await row(me);
      chk('C-4 today + 3 years (the edge) → SAVED; NULL minutes keeps 120', s2.code === 'SAVED' && r2.daily_minutes === 120 && r2.own_exam_dates['qa-coming-soon-183'] === D.edge && Object.keys(r2.own_exam_dates).length === 2, JSON.stringify({ s2, r2 }));
      const g = res(await asUser(me, `select public.fn_get_my_onboarding() r`));
      chk('C-4 fn_get_my_onboarding returns own_exam_dates + avatar_choice', g && g.own_exam_dates && g.own_exam_dates['qa-coming-soon-183'] === D.edge && 'avatar_choice' in g && g.avatar_choice === null && g.daily_minutes === 120, JSON.stringify(g));
      const s3 = await save(30, '{}');
      const r3 = await row(me);
      chk('C-4 {} clears the dates; 30 minutes saved', s3.code === 'SAVED' && r3.daily_minutes === 30 && JSON.stringify(r3.own_exam_dates) === '{}', JSON.stringify({ s3, r3 }));
      const otherAfter = await row(other);
      chk('C-4 the other student\'s row unchanged', JSON.stringify(otherAfter) === JSON.stringify(otherBefore), JSON.stringify({ otherBefore, otherAfter }));
    });

    // ---------------- C-5 the table defends itself
    await block(async () => {
      const me = await stub('c5');
      await q(`insert into public.user_onboarding (user_id) values ($1) on conflict (user_id) do nothing`, [me]);
      const w = (set, p) => run(`update public.user_onboarding set ${set} where user_id = $1`, [me, ...(p || [])]);
      const bad = [await w(`own_exam_dates = '{"a":"x","b":"x","c":"x","d":"x"}'::jsonb`), await w(`own_exam_dates = '[]'::jsonb`), ];
      for (const m of BAD_TABLE_MINUTES) bad.push(await w(`daily_minutes = ${m}`)); // one at a time (one client, savepoints)
      const good = await w('daily_minutes = 120');
      chk(`C-5 4 keys / an array / ${BAD_TABLE_MINUTES.join(' / ')} minutes → 23514; 120 accepted`, bad.every((r) => !r.ok && r.code === '23514') && good.ok && good.n === 1, JSON.stringify({ bad, good }));
    });
  } catch (e) {
    ok = false;
    console.log(`FAIL ONBOARD-1-C-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`ONBOARD-1-C-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 183 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
