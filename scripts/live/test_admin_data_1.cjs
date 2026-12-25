#!/usr/bin/env node
/**
 * ADMIN-DATA-1 (#138) — DB gate AS THE REAL ROLES. Everything runs in ONE transaction that is ALWAYS rolled back
 * (withLiveTransaction): no category, cycle or audit row the gate makes ever persists. Prints counts / booleans only
 * (SAFE-NET masks the rest). Never deletes a real category: the delete is proven on the gate's OWN fixture category.
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present (after the owner's "go")
 *   --pre           the migration is not applied yet: the transaction first runs it (the draft or the numbered file)
 *   AD-1 catalogue: fn_category_delete + fn_exam_cycle_save exist, INVOKER, EXECUTE service_role only; the 4 columns and
 *        the 4 CHECKs exist; anon can read the new columns (public read, status <> archived)
 *   AD-2 anon and a signed-in student / admin JWT (authenticated) cannot execute either function (42501)
 *   AD-3 category delete (service_role): a category with exams (ssc) is refused and names the count; internal is refused
 *        (42501); a wrong typed address is refused; a fixture category referenced through a SCRATCH FK table (created in
 *        the transaction, --local only: LIVE-GATE-NO-DDL) is refused — every FK counts; no actor is refused; the fixture at 0 references is deleted,
 *        returns its icon path, and writes exactly one EXAM_CATEGORY_DELETE audit row with the old row
 *   AD-4 cycle save (service_role, fixture cycle year 2100 on an existing exam): create audited (EXAM_CYCLE_CREATE);
 *        result before the exam end, admit card after the exam start, negative posts, http / spaced link → 23514;
 *        an https link is stored; a PARTIAL update (posts only) keeps every other field and audits ONLY the change;
 *        a no-change save writes no audit row; an unknown key → 22023
 *   AD-5 the rollback file (in the transaction, --local only: LIVE-GATE-NO-DDL): both functions and the 4 columns are gone
 *   AD-6 CYCLE-AI-PREFILL (176, owner 2026-12-18): exam_cycles.dates_tentative boolean NOT NULL DEFAULT false; every
 *        existing row false; anon reads it; fn_exam_cycle_save: create without the key → false, with true → true; a
 *        partial update writes ONLY dates_tentative (audited alone, every other field kept); null / non-boolean refused;
 *        --local: the 176 rollback restores the 172 function and drops the column
 *   Z-1 after the transaction: the gate's OWN rows are unchanged — categories with its fixture slug prefix, cycles of its
 *        fixture year 2100, audit rows of its actor (ADMIN-DATA-Z1-RACE, owner 2026-12-26: never whole-table counts, which
 *        live-journeys' committed E2E fixture cycle changes in parallel). The FAIL line prints before → after per count.
 *        Z-1c negative controls (in the rolled-back transaction, one savepoint each): another gate's category / cycle /
 *        audit row does NOT trip Z-1; a leaked fixture category, a leaked 2100 cycle and a leaked own audit row each DO.
 *   --pre (CYCLE-AI-PREFILL): runs every migration of this gate that is not applied yet — 172 and / or 176 — in order
 * Run: node scripts/live/test_admin_data_1.cjs --local=54329 [--pre]   |   node scripts/live/test_admin_data_1.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const MIG_DIR = path.join(ROOT, 'supabase/migrations');
const NUMBERED = fs.readdirSync(MIG_DIR).find((f) => /_admin_data_1\.sql$/.test(f)) || null;
const SQL = fs.readFileSync(NUMBERED ? path.join(MIG_DIR, NUMBERED) : path.join(ROOT, 'docs/database/drafts/NNN_draft_admin_data_1.sql'), 'utf8');
const ROLLBACK = fs.readFileSync(
  NUMBERED ? path.join(ROOT, `docs/database/rollback/${/^\d{8}000(\d{3})_/.exec(NUMBERED)[1]}_rollback.sql`) : path.join(ROOT, 'docs/database/drafts/NNN_draft_admin_data_1_rollback.sql'),
  'utf8',
);
// CYCLE-AI-PREFILL (176): exam_cycles.dates_tentative + fn_exam_cycle_save accepts it (AD-6)
const NUMBERED_176 = fs.readdirSync(MIG_DIR).find((f) => /_cycle_dates_tentative\.sql$/.test(f)) || null;
const SQL_176 = NUMBERED_176 ? fs.readFileSync(path.join(MIG_DIR, NUMBERED_176), 'utf8') : null;
const ROLLBACK_176 = NUMBERED_176 ? fs.readFileSync(path.join(ROOT, 'docs/database/rollback/176_rollback.sql'), 'utf8') : null;
const ACTOR = 'admin-data-1-gate@courage-library.test';
const FIX = 'qa-admin-data-1-fixture';

/** Pure (Z-1): own-row counts before vs after; the detail always carries both numbers per count. */
function z1Verdict(b, a) {
  const keys = [['cats', 'fixture categories'], ['cycles', '2100 cycles'], ['audit', 'own audit rows']];
  const ok = keys.every(([k]) => Number.isInteger(b && b[k]) && b[k] === (a && a[k]));
  return { ok, detail: keys.map(([k, l]) => `${l} ${b && b[k]} → ${a && a[k]}`).join(' · ') };
}

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 400)}`);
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
  let sp = 0;
  const as = async (role, claims, s, p) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      await c.query(`SET LOCAL ROLE ${role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const r = await c.query(s, p);
      await c.query('RESET ROLE');
      await c.query(`RELEASE SAVEPOINT ${name}`);
      return { code: null, rows: r.rows, msg: '' };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await c.query('RESET ROLE');
      return { code: e.code || 'ERR', rows: [], msg: String(e.message || '') };
    }
  };
  const SVC = { role: 'service_role' };
  const svc = (s, p) => as('service_role', SVC, s, p);
  // Z-1: only what this gate itself can leave behind (ADMIN-DATA-Z1-RACE) — never whole-table counts
  const baseline = async () =>
    one(`select (select count(*) from public.exam_categories where left(slug, length($2)) = $2)::int cats,
                (select count(*) from public.exam_cycles where cycle_year = 2100)::int cycles,
                (select count(*) from public.admin_audit_logs where actor_email = $1)::int audit`, [ACTOR, FIX]);
  try {
    const led = await one(`select count(*)::int n from public.schema_migration_ledger where filename like '%\\_admin\\_data\\_1.sql' and status = 'APPLIED'`);
    const led176 = NUMBERED_176 ? await one(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [NUMBERED_176]) : { n: 1 };
    // --pre: whichever of 172 / 176 is not applied yet runs inside the rolled-back transaction
    if (PRE && led.n > 0 && led176.n > 0) throw new Error('--pre refused: the ADMIN-DATA-1 migrations (172, 176) are already APPLIED');
    if (!PRE && (led.n === 0 || led176.n === 0)) throw new Error('an ADMIN-DATA-1 migration (172 / 176) is not applied (use --pre)');
    const before = await baseline();

    await withLiveTransaction(c, async () => {
      if (PRE && led.n === 0) await c.query(SQL);
      if (PRE && SQL_176 && led176.n === 0) await c.query(SQL_176);
      const audit = async (type) => (await one(`select count(*)::int n from public.admin_audit_logs where actor_email = $1 and action_type = $2`, [ACTOR, type])).n;

      // ---------- AD-1 catalogue
      const fns = await q(`select p.proname, p.prosecdef d,
            has_function_privilege('service_role', p.oid, 'EXECUTE') s, has_function_privilege('anon', p.oid, 'EXECUTE') a,
            has_function_privilege('authenticated', p.oid, 'EXECUTE') u
          from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
         where ns.nspname = 'public' and p.proname in ('fn_category_delete', 'fn_exam_cycle_save') order by 1`);
      chk('AD-1 both functions exist, INVOKER, EXECUTE service_role only',
        fns.length === 2 && fns.every((f) => !f.d && f.s && !f.a && !f.u), JSON.stringify(fns));
      const cols = await q(`select column_name c, data_type t from information_schema.columns where table_schema = 'public' and table_name = 'exam_cycles'
         and column_name in ('admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies') order by 1`);
      chk('AD-1 the 4 columns (date, date, text, integer)', cols.map((x) => `${x.c}:${x.t}`).join() === 'admit_card_date:date,official_notice_url:text,result_date:date,total_vacancies:integer', JSON.stringify(cols));
      const cons = await one(`select count(*)::int n from pg_constraint where conrelid = 'public.exam_cycles'::regclass and conname in
         ('exam_cycles_total_vacancies_nonneg', 'exam_cycles_result_after_exam', 'exam_cycles_admit_card_before_exam', 'exam_cycles_notice_url_https')`);
      chk('AD-1 the 4 CHECKs', cons.n === 4, cons.n);
      const anonRead = await as('anon', { role: 'anon' }, `select admit_card_date, result_date, official_notice_url, total_vacancies from public.exam_cycles limit 1`);
      chk('AD-1 anon can read the new public columns', anonRead.code === null, anonRead.code);

      // ---------- AD-2 roles
      const STUDENT = { sub: crypto.randomUUID(), role: 'authenticated', app_metadata: {} };
      const ADMIN = { sub: crypto.randomUUID(), role: 'authenticated', aal: 'aal2', app_metadata: { role: 'admin' } };
      for (const [label, role, claims] of [['anon', 'anon', { role: 'anon' }], ['student', 'authenticated', STUDENT], ['admin JWT', 'authenticated', ADMIN]]) {
        const d = await as(role, claims, `select public.fn_category_delete(gen_random_uuid(), 'x', null, $1)`, [ACTOR]);
        const s = await as(role, claims, `select public.fn_exam_cycle_save(null, gen_random_uuid(), '{}'::jsonb, null, $1)`, [ACTOR]);
        chk(`AD-2 ${label} cannot execute fn_category_delete / fn_exam_cycle_save (42501)`, d.code === '42501' && s.code === '42501', `${d.code} / ${s.code}`);
      }

      // ---------- AD-3 category delete
      const DEL = `select public.fn_category_delete($1, $2, null, $3) r`;
      const ssc = await one(`select c.id, count(e.id)::int n from public.exam_categories c left join public.exams e on e.category_id = c.id where c.slug = 'ssc' group by c.id`);
      if (ssc && ssc.n > 0) {
        const r = await svc(DEL, [ssc.id, 'ssc', ACTOR]);
        const still = await one(`select count(*)::int n from public.exam_categories where id = $1`, [ssc.id]);
        chk('AD-3 a category with exams is refused and names the count; it stays', r.code === 'P0001' && r.msg.includes(`"exams.category_id": ${ssc.n}`) && still.n === 1, `${r.code} ${r.msg.slice(0, 160)}`);
      } else chk('AD-3 a category with exams exists to test against (ssc)', false, 'ssc has no exams');
      const internal = await one(`select id, slug from public.exam_categories where is_internal limit 1`);
      const ri = await svc(DEL, [internal.id, internal.slug, ACTOR]);
      chk('AD-3 the internal category is refused (42501)', ri.code === '42501', ri.code);

      const mk = async (slug) => (await svc(`insert into public.exam_categories (slug, name, display_order, is_active) values ($1, 'QA admin data fixture', 999, false) returning id`, [slug])).rows[0].id;
      const fx1 = await mk(`${FIX}-a`);
      const wrong = await svc(DEL, [fx1, 'ssc', ACTOR]);
      chk('AD-3 a wrong typed address is refused (22023)', wrong.code === '22023' && /confirmation does not match/.test(wrong.msg), wrong.code);
      const noActor = await svc(`select public.fn_category_delete($1, $2, null, null)`, [fx1, `${FIX}-a`]);
      chk('AD-3 no actor is refused (22023)', noActor.code === '22023', noActor.code);
      // a scratch table with an FK to the category: every FK counts. DDL → LOCAL ONLY (owner rule LIVE-GATE-NO-DDL: no DDL
      // against public.* on the project database; there the exams FK case above proves the reference check)
      if (LOCAL) await c.query(`create table public.zz_admin_data_1_scratch (category_id uuid references public.exam_categories(id))`);
      if (LOCAL) await c.query(`grant select on public.zz_admin_data_1_scratch to service_role`);
      if (LOCAL) {
        await c.query(`insert into public.zz_admin_data_1_scratch values ($1)`, [fx1]);
        const scratch = await svc(DEL, [fx1, `${FIX}-a`, ACTOR]);
        chk('AD-3 a reference through ANY foreign key (scratch table, local only) is refused', scratch.code === 'P0001' && /zz_admin_data_1_scratch\.category_id/.test(scratch.msg), `${scratch.code} ${scratch.msg.slice(0, 160)}`);
        await c.query(`delete from public.zz_admin_data_1_scratch where category_id = $1`, [fx1]);
      } else console.log('SKIP AD-3 scratch-FK reference (local only: LIVE-GATE-NO-DDL)');
      const sha = crypto.createHash('sha256').update('admin-data-1').digest('hex');
      await svc(`update public.exam_categories set icon_sha256 = $2, icon_alt = 'QA fixture icon' where id = $1`, [fx1, sha]);
      const a0 = await audit('EXAM_CATEGORY_DELETE');
      const okDel = await svc(DEL, [fx1, `${FIX}-a`, ACTOR]);
      const gone = await one(`select count(*)::int n from public.exam_categories where id = $1`, [fx1]);
      const row = await one(`select old_value, new_value, target_id from public.admin_audit_logs where actor_email = $1 and action_type = 'EXAM_CATEGORY_DELETE' order by created_at desc limit 1`, [ACTOR]);
      const res = okDel.rows[0] && okDel.rows[0].r;
      chk('AD-3 at 0 references the fixture is deleted', okDel.code === null && gone.n === 0, `${okDel.code} ${okDel.msg.slice(0, 160)}`);
      chk('AD-3 it returns the icon path (files are removed after the commit)', res && res.old_icon_path === `categories/${fx1}/${sha}.webp`, JSON.stringify(res));
      chk('AD-3 exactly one EXAM_CATEGORY_DELETE audit row with the old row', (await audit('EXAM_CATEGORY_DELETE')) === a0 + 1 && row && row.target_id === fx1 && row.old_value.slug === `${FIX}-a` && row.new_value === null, JSON.stringify(row && row.old_value));

      // ---------- AD-4 cycle save
      const exam = await one(`select e.id from public.exams e where not exists (select 1 from public.exam_cycles y where y.exam_id = e.id and y.cycle_year = 2100) order by e.slug limit 1`);
      const SAVE = `select public.fn_exam_cycle_save($1, $2, $3::jsonb, null, $4) r`;
      const c0 = await audit('EXAM_CYCLE_CREATE');
      const created = await svc(SAVE, [null, exam.id, JSON.stringify({ cycle_year: 2100, status: 'upcoming', exam_window_start: '2100-03-01', exam_window_end: '2100-03-10', official_notice_url: 'https://ssc.gov.in/notice/2100.pdf' }), ACTOR]);
      const cid = created.rows[0] && created.rows[0].r.id;
      chk('AD-4 create works and is audited (EXAM_CYCLE_CREATE)', created.code === null && cid && (await audit('EXAM_CYCLE_CREATE')) === c0 + 1, `${created.code} ${created.msg.slice(0, 160)}`);
      const upd = (vals) => svc(SAVE, [cid, null, JSON.stringify(vals), ACTOR]);
      for (const [label, vals, con] of [
        ['result before the exam end', { result_date: '2100-03-09' }, 'exam_cycles_result_after_exam'],
        ['admit card after the exam start', { admit_card_date: '2100-03-02' }, 'exam_cycles_admit_card_before_exam'],
        ['negative posts', { total_vacancies: -1 }, 'exam_cycles_total_vacancies_nonneg'],
        ['an http link', { official_notice_url: 'http://ssc.gov.in/n.pdf' }, 'exam_cycles_notice_url_https'],
        ['a link with a space', { official_notice_url: 'https://ssc.gov.in/a b.pdf' }, 'exam_cycles_notice_url_https'],
        ['a javascript: link', { official_notice_url: 'javascript:alert(1)' }, 'exam_cycles_notice_url_https'],
      ]) {
        const r = await upd(vals);
        chk(`AD-4 ${label} is refused by the DB (23514 ${con})`, r.code === '23514' && r.msg.includes(con), `${r.code} ${r.msg.slice(0, 120)}`);
      }
      const okEdges = await upd({ admit_card_date: '2100-03-01', result_date: '2100-03-10' });
      chk('AD-4 admit card ON the exam start and result ON the exam end are fine', okEdges.code === null, okEdges.msg.slice(0, 120));
      const u0 = await audit('EXAM_CYCLE_UPDATE');
      const partial = await upd({ total_vacancies: 500 });
      const after = await one(`select exam_window_start::text s, exam_window_end::text e, official_notice_url u, admit_card_date::text a, result_date::text r, total_vacancies v, status from public.exam_cycles where id = $1`, [cid]);
      const last = await one(`select old_value, new_value from public.admin_audit_logs where actor_email = $1 and action_type = 'EXAM_CYCLE_UPDATE' and target_id = $2 and new_value ? 'total_vacancies' limit 1`, [ACTOR, cid]);
      chk('AD-4 a partial update (posts only) keeps every other field',
        partial.code === null && after.v === 500 && after.s === '2100-03-01' && after.e === '2100-03-10' && after.u === 'https://ssc.gov.in/notice/2100.pdf' && after.a === '2100-03-01' && after.r === '2100-03-10' && after.status === 'upcoming',
        JSON.stringify(after));
      chk('AD-4 its audit row holds ONLY the changed column', (await audit('EXAM_CYCLE_UPDATE')) === u0 + 1 && last && Object.keys(last.new_value).join() === 'total_vacancies' && last.new_value.total_vacancies === 500 && last.old_value.total_vacancies === null, JSON.stringify(last));
      const u1 = await audit('EXAM_CYCLE_UPDATE');
      const same = await upd({ total_vacancies: 500 });
      chk('AD-4 a save with no change writes no audit row', same.code === null && same.rows[0].r.changed === false && (await audit('EXAM_CYCLE_UPDATE')) === u1, JSON.stringify(same.rows[0] && same.rows[0].r));
      // every field set now; a one-field update for EACH field must leave all the others exactly as they were
      await upd({ notification_date: '2099-06-01', application_start_date: '2099-06-10', application_end_date: '2099-07-01', total_vacancies: 499 });
      const full = await one(`select count(*)::int n from public.exam_cycles where id = $1 and num_nulls(notification_date, application_start_date, application_end_date, exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies) = 0`, [cid]);
      if (full.n !== 1) chk('AD-4 setup: every field set before the one-field updates', false, 'a field is empty');
      const FIELDS = { cycle_year: 2100, status: 'active', notification_date: '2099-06-02', application_start_date: '2099-06-11', application_end_date: '2099-07-02', exam_window_start: '2100-03-01', result_date: '2100-04-01', exam_window_end: '2100-03-11', admit_card_date: '2100-02-20', official_notice_url: 'https://ssc.gov.in/notice/2100-b.pdf', total_vacancies: 501 };
      const ROW = `select cycle_year, status, notification_date::text, application_start_date::text, application_end_date::text, exam_window_start::text, exam_window_end::text, admit_card_date::text, result_date::text, official_notice_url, total_vacancies from public.exam_cycles where id = $1`;
      const kept = [];
      for (const [k, v] of Object.entries(FIELDS)) {
        const pre = await one(ROW, [cid]);
        const r = await upd({ [k]: v });
        const post = await one(ROW, [cid]);
        const others = Object.keys(pre).filter((x) => x !== k && String(pre[x]) !== String(post[x]));
        if (r.code || others.length || String(post[k]) !== String(v)) kept.push(`${k}: ${r.code || ''} changed ${others.join('/') || '-'}`);
      }
      chk('AD-4 a one-field update keeps all 10 other fields (each of the 11 fields)', kept.length === 0, kept.join('; '));
      const unknown = await upd({ exam_id: crypto.randomUUID() });
      chk('AD-4 an unknown key is refused (22023)', unknown.code === '22023', unknown.code);

      // ---------- AD-6 CYCLE-AI-PREFILL (176): the tentative-dates flag
      if (SQL_176) {
        const col = await one(`select data_type t, is_nullable n, column_default d from information_schema.columns
             where table_schema = 'public' and table_name = 'exam_cycles' and column_name = 'dates_tentative'`);
        chk('AD-6 dates_tentative is boolean NOT NULL DEFAULT false', col && col.t === 'boolean' && col.n === 'NO' && col.d === 'false', JSON.stringify(col));
        // only while 176 runs in this transaction (--pre): afterwards the owner may mark real cycles tentative
        if (PRE && led176.n === 0) {
          const real = await one(`select count(*)::int n, count(*) filter (where dates_tentative)::int t from public.exam_cycles where id <> $1`, [cid]);
          chk('AD-6 every existing cycle is false (only the default)', real.n > 0 && real.t === 0, JSON.stringify(real));
        } else console.log('SKIP AD-6 existing rows all false (checked with --pre, when 176 runs in the transaction)');
        const anonRead = await as('anon', { role: 'anon' }, `select count(dates_tentative)::int n from public.exam_cycles`);
        chk('AD-6 anon reads the column (public exam information)', anonRead.code === null && anonRead.rows[0].n > 0, `${anonRead.code} ${anonRead.msg.slice(0, 120)}`);
        const flag = async (id) => (await one(`select dates_tentative t from public.exam_cycles where id = $1`, [id])).t;
        chk('AD-6 the fixture cycle (created without the key) is false', (await flag(cid)) === false, 'not false');
        const ex2 = await one(`select e.id from public.exams e where e.id <> $1 and not exists (select 1 from public.exam_cycles y where y.exam_id = e.id and y.cycle_year = 2100) order by e.slug limit 1`, [exam.id]);
        const made = await svc(SAVE, [null, ex2.id, JSON.stringify({ cycle_year: 2100, status: 'upcoming', dates_tentative: true }), ACTOR]);
        const cid2 = made.rows[0] && made.rows[0].r.id;
        chk('AD-6 create with dates_tentative true stores true', made.code === null && cid2 && (await flag(cid2)) === true, `${made.code} ${made.msg.slice(0, 120)}`);
        const ROW6 = `select cycle_year, status, notification_date::text, application_start_date::text, application_end_date::text, exam_window_start::text, exam_window_end::text, admit_card_date::text, result_date::text, official_notice_url, total_vacancies from public.exam_cycles where id = $1`;
        const pre6 = await one(ROW6, [cid]);
        const u6 = await audit('EXAM_CYCLE_UPDATE');
        const tog = await upd({ dates_tentative: true });
        const post6 = await one(ROW6, [cid]);
        const last6 = await one(`select old_value, new_value from public.admin_audit_logs where actor_email = $1 and action_type = 'EXAM_CYCLE_UPDATE' and target_id = $2 and new_value ? 'dates_tentative' limit 1`, [ACTOR, cid]);
        chk('AD-6 toggling it on writes only dates_tentative and keeps every other field', tog.code === null && (await flag(cid)) === true && JSON.stringify(pre6) === JSON.stringify(post6), `${tog.code} ${JSON.stringify(post6)}`);
        chk('AD-6 its audit row holds ONLY dates_tentative (false → true)', (await audit('EXAM_CYCLE_UPDATE')) === u6 + 1 && last6 && Object.keys(last6.new_value).join() === 'dates_tentative' && last6.old_value.dates_tentative === false && last6.new_value.dates_tentative === true, JSON.stringify(last6));
        const off = await upd({ dates_tentative: false });
        chk('AD-6 toggling it off stores false', off.code === null && (await flag(cid)) === false, off.code);
        const nul = await upd({ dates_tentative: null });
        // 'yes' / 'on' / '1' are valid PostgreSQL boolean literals (the server form sends only true / false); 'maybe' is not
        const bad = await upd({ dates_tentative: 'maybe' });
        chk('AD-6 null and a non-boolean are refused (23502 / 22P02)', nul.code === '23502' && bad.code === '22P02', `${nul.code} / ${bad.code}`);
        const keep = await upd({ total_vacancies: 777 });
        chk('AD-6 an update without the key keeps the flag', keep.code === null && (await flag(cid)) === false && (await flag(cid2)) === true, keep.code);
        if (LOCAL) {
          await c.query(ROLLBACK_176);
          const gone = await one(`select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'exam_cycles' and column_name = 'dates_tentative')::int c,
                position('dates_tentative' in pg_get_functiondef('public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)'::regprocedure)) p`);
          const after172 = await svc(SAVE, [cid, null, JSON.stringify({ dates_tentative: true }), ACTOR]);
          chk('AD-6 the 176 rollback drops the column and restores the 172 function (local only)', gone.c === 0 && gone.p === 0 && after172.code === '22023', `${JSON.stringify(gone)} ${after172.code}`);
        } else console.log('SKIP AD-6 176 rollback round trip (local only: LIVE-GATE-NO-DDL)');
      }

      // ---------- AD-5 rollback file (inside this transaction) — DDL → LOCAL ONLY (LIVE-GATE-NO-DDL)
      if (LOCAL) await c.query(ROLLBACK);
      if (LOCAL) {
        const left = await one(`select (select count(*) from pg_proc where proname in ('fn_category_delete', 'fn_exam_cycle_save'))::int f,
              (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'exam_cycles'
                 and column_name in ('admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies'))::int c`);
        chk('AD-5 the rollback removes both functions and the 4 columns (local only)', left.f === 0 && left.c === 0, JSON.stringify(left));
      } else console.log('SKIP AD-5 rollback round trip (local only: LIVE-GATE-NO-DDL; proven on the local PostgreSQL)');

      // ---------- Z-1c negative controls for Z-1's own-row counts (each in a savepoint of this rolled-back transaction)
      const z1c = async (label, insert, wantTrip) => {
        await c.query('SAVEPOINT z1c');
        let made = null;
        let v = null;
        try {
          const x0 = await baseline();
          await insert();
          made = true;
          v = z1Verdict(x0, await baseline());
        } catch (e) {
          made = `insert failed ${e.code || ''}`;
        } finally {
          await c.query('ROLLBACK TO SAVEPOINT z1c');
        }
        chk(`Z-1c ${label}`, made === true && v.ok === !wantTrip, made === true ? v.detail : made);
      };
      const rnd = crypto.randomBytes(3).toString('hex');
      await z1c("another gate's committed category does NOT trip Z-1", () => svc(`insert into public.exam_categories (slug, name, display_order, is_active) values ($1, 'QA other gate category', 999, false)`, [`qa-z1c-other-${rnd}`]).then((r) => { if (r.code) throw Object.assign(new Error('svc'), { code: r.code }); }), false);
      // cycles: no exam_cycles insert here — outside the db shards a cycle write needs its own CYCLE_YEARS year
      // (LIVE-ISOLATION-1 I-2 / I-3), so the cycle controls use rows that already exist in this transaction
      const cyc = await one(`select count(*) filter (where cycle_year = 2100)::int own, count(*) filter (where cycle_year <> 2100)::int other from public.exam_cycles`);
      const inTx = await baseline();
      chk("Z-1c other gates' cycles (every year but 2100) are NOT counted by Z-1", cyc.other > 0 && inTx.cycles === cyc.own, `other-year cycles ${cyc.other} · Z-1 counts ${inTx.cycles} = 2100 cycles ${cyc.own}`);
      await z1c("another actor's audit row does NOT trip Z-1", () => c.query(`insert into public.admin_audit_logs (action_type, actor_email, target_entity) values ('Z1C_CONTROL', $1, 'z1c_control')`, ['other-gate-z1c@courage-library.test']), false);
      await z1c('a leaked fixture category DOES trip Z-1', () => svc(`insert into public.exam_categories (slug, name, display_order, is_active) values ($1, 'QA admin data fixture', 999, false)`, [`${FIX}-z1c`]).then((r) => { if (r.code) throw Object.assign(new Error('svc'), { code: r.code }); }), true);
      { const v = z1Verdict(before, { ...before, cycles: inTx.cycles });
        chk('Z-1c a leaked 2100 cycle DOES trip Z-1 (this gate\'s own AD-4 cycle, as if it had persisted)', inTx.cycles > before.cycles && v.ok === false, v.detail); }
      await z1c('a leaked own audit row DOES trip Z-1', () => c.query(`insert into public.admin_audit_logs (action_type, actor_email, target_entity) values ('Z1C_CONTROL', $1, 'z1c_control')`, [ACTOR]), true);
    });

    const z = z1Verdict(before, await baseline());
    chk("Z-1 nothing of the gate persisted (its fixture categories / 2100 cycles / own audit rows unchanged)", z.ok, z.detail);
  } catch (e) {
    ok = false;
    console.log(`FAIL ${String(e && e.message ? e.message : e).slice(0, 400)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nADMIN-DATA-1-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
