#!/usr/bin/env node
/**
 * MOCK-MEDIUM-LIVE (migration 163; owner Step 0 approved 2026-12-09) — one rolled-back transaction.
 * Fixtures (all rolled back): on the internal QA exam (qa-syllabus-test) cycles / patterns / full-length templates / mocks
 * of its own; QA fixture topics under a NON-language root subject A (and B) and a LANGUAGE root subject L; QA questions
 * published through the official path in English or Hindi (publishQaQuestion { language }); a synthetic student.
 * Every build check first publishes its OWN fresh questions (Q7: a new mock never reuses another mock's questions), so a
 * check and its negative control each draw from a pool nobody else holds. Assumes (as MOCK-SAFETY-LIVE ML-1 does) that
 * the QA exam holds no persistent published question on these subjects.
 *   MM-0  (--pre) the preflight md5 pins hold (the migration applies) and the rollback restores the 161 / 160
 *         definitions byte-exactly, drops the 4 functions and the column (in a savepoint, before any fixture)
 *   MM-0b grants / SECURITY DEFINER: the 4 new functions INVOKER, no anon / authenticated EXECUTE (authenticated → 42501
 *         on the counter); the counter + the 2 rules service_role; fn_mock_build / the guard keep DEFINER + grants;
 *         the lock trigger on UPDATE OF medium
 *   MM-1  an English-medium mock's non-LANGUAGE section never gets a Hindi question (an OLDER Hindi question exists)
 *   MM-2  a direct insert of a Hindi version into an English mock's non-LANGUAGE section → MOCK_MEDIUM_MISMATCH; an
 *         English version there and a Hindi version in its LANGUAGE section → accepted (positive controls)
 *   MM-3  a LANGUAGE section draws regardless of the medium: the English mock's L section holds the Hindi question; the
 *         counter's in_medium for L = the any-language count
 *   MM-4  medium NULL builds exactly as 161: the 161 builder (restored in an undone savepoint) and the 163 builder pick
 *         the same questions / totals for the same NULL fixture; MM-4b every mock that existed: never rebuilt
 *         (ALREADY_BUILT), questions unchanged, every published static mock complete (the CGL mocks keep their build)
 *   MM-5  medium update before build → allowed (en → hi → NULL); after build → MEDIUM_LOCKED (to another medium and to
 *         NULL); another column of the built mock still updates
 *   MM-6  short per medium (the counter): for an en / hi / NULL mock, fn_mock_eligible_counts in_medium and eligible =
 *         independent counts; a hi mock needing one more than its Hindi pool → MOCK_SHORT naming the section with the
 *         Hindi count; nothing written
 *   MM-7  choice groups (161) on a medium mock: a Hindi mock with N (A) + group {G1 (B), G2 (L)} builds (G1 / G2 grouped,
 *         totals N + ONE member); an attempt with G1 chosen → answers in N and G1 written, in G2 → 42501; no choice →
 *         CHOICE_REQUIRED
 *   MM-8  Q7 no reuse: a second English mock of the exam gets no question of the first; a third, needing one more than
 *         the unused pool, is MOCK_SHORT (never reuses), nothing written; the rule is per exam + medium: the same question
 *         is not "used" for a NULL-medium mock of the exam nor for a mock of another exam
 *   MM-9  Q7 scope = the FULL series only, both ways (owner 2026-12-09): a Daily Mock (weekly program: template
 *         <exam>-daily-<day> of test_type full_length — the strictest case — and mock <exam>-daily-<day>-mock) builds from
 *         the exam's whole pool: it needs every eligible question of its subject (one of them already in a full mock of
 *         the same exam + medium) and BUILDS, holding that question (reuse allowed, as before 163); its questions are not
 *         "used" for a full mock (a later full mock's eligible = pool − the full mock's one); a full mock needing the whole
 *         pool is MOCK_SHORT (full-series no-reuse holds); fn_mock_in_full_series = true for the full mock, false for the
 *         daily one
 *   MM-10 the public exam-page read (fn_public_exam_mocks, PAY-1): anon reads the medium of a published static mock of the
 *         exam (the last column); a draft mock of the exam is never listed; anon still cannot read mock_tests directly
 *         (42501)
 * Negative controls (each in a savepoint, undone; each must make its check FAIL):
 *   NC-1 the medium filter removed (fn_mock_medium_fits: OR true) → MM-1 FAILS
 *   NC-2 the guard clause a no-op (MOCK_MEDIUM_MISMATCH → NOTICE) → MM-2 FAILS
 *   NC-3 the LANGUAGE exemption removed → MM-3 FAILS
 *   NC-4 the lock a no-op (MEDIUM_LOCKED → NOTICE) → MM-5 FAILS
 *   NC-5 the no-reuse exclusion removed (fn_mock_question_used_elsewhere: AND false) → MM-8 FAILS
 *   NC-6 the full-series scope removed from fn_mock_question_used_elsewhere (both sides → true) → MM-9 FAILS
 *   NC-7 the published filter removed from fn_public_exam_mocks → MM-10 FAILS
 * Run: node scripts/live/test_mock_medium_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   163 is not applied yet: the transaction first runs the migration
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const { kindSql } = require('./_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic, publishQaQuestion } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261209000163_mock_medium.sql'), 'utf8');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/163_rollback.sql'), 'utf8');
// the 161 builder, as the rollback restores it (MM-4 compares the 163 builder's NULL-medium pick against it)
const BUILD_161 = (() => {
  const i = RB.indexOf('CREATE OR REPLACE FUNCTION public.fn_mock_build(');
  return RB.slice(i, RB.indexOf('$function$\n;', i) + '$function$\n'.length);
})();
const PIN = (fn) => (SQL.match(new RegExp(`'public\\.${fn}\\([^']*'::regprocedure\\)\\) <> '([0-9a-f]{32})'`)) || [])[1];
const NEW_FNS = ['public.fn_mock_medium_fits(text,uuid,text)', 'public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)', 'public.fn_mock_eligible_counts(uuid,uuid[])', 'public.fn_mock_tests_medium_lock()', 'public.fn_mock_in_full_series(uuid)'];
// the new functions service_role executes (all but the lock trigger function)
const SERVICE_FNS = NEW_FNS.filter((f) => f !== 'public.fn_mock_tests_medium_lock()');
const PUBLIC_LIST = 'public.fn_public_exam_mocks(uuid)';
// the full series (Q7 scope), written out independently of fn_mock_in_full_series: m = the mock, t = its template
const FULL_SERIES_SQL = (m, t) => `(${m}.is_dynamic is not true and ${t}.test_type = 'full_length' and ${t}.slug not like '%-daily-%' and ${t}.slug not like '%-daily' and ${m}.slug not like '%-daily-%' and ${m}.slug not like '%-daily' and ${t}.slug <> 'ca-daily-quiz-template')`;

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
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
  const inSp = async (fn, { undo = false } = {}) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${name}` : `RELEASE SAVEPOINT ${name}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return { ok: false, code: e.code, msg: String(e.message) };
    }
  };
  /** as a role with JWT claims (the student); undone with the savepoint on an error, reset on success */
  const as = async (role, claims, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(s, p);
    await c.query('RESET ROLE');
    await c.query(`select set_config('request.jwt.claims', '', true)`);
    return r.rowCount;
  });
  /** as a role (anon), the rows + column names; undone with the savepoint on an error, reset on success */
  const asRows = async (role, claims, s, p) => {
    let fields = [];
    const r = await inSp(async () => {
      await c.query(`SET LOCAL ROLE ${role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const x = await c.query(s, p);
      await c.query('RESET ROLE');
      await c.query(`select set_config('request.jwt.claims', '', true)`);
      fields = x.fields.map((f) => f.name);
      return x.rows;
    });
    return { ...r, fields };
  };
  const substrRand = () => crypto.randomBytes(4).toString('hex');
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const md5def = async (sig) => (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;
  const mockQs = async (mock) => (await q(`select ms.section_order, mq.question_order, mq.question_version_id::text v, mq.marks::text m, mq.negative_mark::text n
      from mock_questions mq join mock_sections ms on ms.id = mq.mock_section_id where mq.mock_test_id = $1 order by mq.question_order`, [mock]));
  const md5 = (rows) => crypto.createHash('md5').update(JSON.stringify(rows)).digest('hex');

  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'mock_tests' and column_name = 'medium') p`)).p;
      if (PRE && present) throw Object.assign(new Error('--pre but mock_tests.medium exists (163 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('MM-0 migration 163 present', false, 'mock_tests.medium absent (163 not applied) — run with --pre');
        return;
      }

      // ---------- MM-4b (before): every existing mock's questions
      const existing = await q(`select id::text id, slug, status, is_dynamic from mock_tests order by slug`);
      const before = {};
      for (const m of existing) before[m.id] = md5(await mockQs(m.id));

      // ---------- MM-0 (--pre): apply, then the rollback restores byte-exactly (undone)
      if (PRE) {
        const pins = { build: await md5def('public.fn_mock_build(uuid,jsonb)'), guard: await md5def('public.fn_qf_guard_mock_question_version()'), list: await md5def(PUBLIC_LIST) };
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('MM-0 the migration applies (preflight md5 pins = the live definitions)', false, `${applied.code} ${applied.msg} · live md5 ${JSON.stringify(pins)} · pinned ${JSON.stringify({ build: PIN('fn_mock_build'), guard: PIN('fn_qf_guard_mock_question_version') })}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          const left = (await one(`select (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'mock_tests' and column_name = 'medium')
              + (select count(*)::int from unnest($1::text[]) f where to_regprocedure(f) is not null) n`, [NEW_FNS])).n;
          const anonList = (await one(`select has_function_privilege('anon', $1, 'EXECUTE') a`, [PUBLIC_LIST])).a;
          return { build: await md5def('public.fn_mock_build(uuid,jsonb)'), guard: await md5def('public.fn_qf_guard_mock_question_version()'), list: await md5def(PUBLIC_LIST), anonList, left };
        }, { undo: true });
        chk('MM-0 (--pre) the migration applies; the rollback restores the 161 / 160 definitions and the 145 fn_public_exam_mocks byte-exactly (anon EXECUTE kept) and drops the 5 functions + the column',
          rb.ok && rb.v.build === pins.build && rb.v.guard === pins.guard && rb.v.list === pins.list && rb.v.anonList === true && rb.v.left === 0, JSON.stringify({ pins, rb }));
      }

      // ---------- MM-0b grants / SECURITY DEFINER
      const g = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d, has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s
          from unnest($1::text[]) f`, [[...NEW_FNS, 'public.fn_mock_build(uuid,jsonb)', 'public.fn_qf_guard_mock_question_version()', PUBLIC_LIST]]);
      const G = Object.fromEntries(g.map((r) => [r.f, r]));
      const trg = (await one(`select count(*)::int n from pg_trigger where not tgisinternal and tgname = 'trg_mock_tests_medium_lock' and tgrelid = 'public.mock_tests'::regclass and (tgtype::int & 16) <> 0`)).n;

      // ---------- fixtures
      let admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      if (!admin) throw new Error('the QA admin identity is missing');
      const student = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'mm-live-student-' || substr(md5(random()::text), 1, 8) || '@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      const STUDENT = ['authenticated', { sub: student, role: 'authenticated' }];
      const asAuth = await as(...STUDENT, `select * from public.fn_mock_eligible_counts(gen_random_uuid(), '{}'::uuid[])`, []);
      chk('MM-0b grants: the 5 new functions INVOKER, no anon / authenticated EXECUTE (authenticated → 42501); counter + rules + full-series test service_role; builder / guard keep DEFINER; fn_public_exam_mocks DEFINER + anon / authenticated; lock trigger on UPDATE OF medium',
        NEW_FNS.every((f) => G[f].d === false && !G[f].a && !G[f].u) && SERVICE_FNS.every((f) => G[f].s)
          && G[PUBLIC_LIST].d && G[PUBLIC_LIST].a && G[PUBLIC_LIST].u && G[PUBLIC_LIST].s
          && G['public.fn_mock_build(uuid,jsonb)'].d && !G['public.fn_mock_build(uuid,jsonb)'].u && G['public.fn_mock_build(uuid,jsonb)'].s
          && G['public.fn_qf_guard_mock_question_version()'].d && !G['public.fn_qf_guard_mock_question_version()'].u
          && trg === 1 && !asAuth.ok && asAuth.code === '42501', JSON.stringify({ g, trg, asAuth: asAuth.code }));

      const qa = (await one(`select id::text id from exams where slug = 'qa-syllabus-test'`)).id;
      const nonLang = await q(`select distinct on (r.id) t.id::text topic, r.id::text subject from canonical_taxonomy_nodes t join canonical_taxonomy_nodes r on r.id = t.root_subject_id
          where t.node_type = 'TOPIC' and t.is_active and r.subject_type is distinct from 'LANGUAGE' order by r.id, t.name limit 2`);
      const lang = await one(`select t.id::text topic, r.id::text subject from canonical_taxonomy_nodes t join canonical_taxonomy_nodes r on r.id = t.root_subject_id
          where t.node_type = 'TOPIC' and t.is_active and r.subject_type = 'LANGUAGE' order by r.name, t.name limit 1`);
      if (nonLang.length < 2) throw new Error('two non-LANGUAGE subjects with an active topic are needed');
      if (!lang) throw new Error('a LANGUAGE subject (English / Hindi) with an active topic is needed');
      const [A, B] = nonLang.map((x) => x.subject);
      const L = lang.subject;
      const TA = await qaTopic(q, nonLang[0].topic, 'mm-qa-a', 'MM QA topic A');
      const TB = await qaTopic(q, nonLang[1].topic, 'mm-qa-b', 'MM QA topic B');
      const TL = await qaTopic(q, lang.topic, 'mm-qa-l', 'MM QA topic L');
      let fresh = 0;
      // MM-NC1-ORDER (dispatch 48254829448): every fixture question is created in ONE transaction, so now() gave them all the
      // same created_at and the builder's "oldest first" (created_at, id) fell back to the random uuid — NC-1 then caught the
      // removed medium filter only when a Hindi uuid sorted first. Each fixture question now gets its own, increasing
      // created_at (clock_timestamp), so "an OLDER Hindi question exists" is true by construction (fixture row, pinned by id).
      const pub = async (topic, language) => {
        const qid = await publishQaQuestion(q, topic, admin, `MM ${language} ${++fresh}`, { language });
        await q(`update public.questions set created_at = clock_timestamp() where id = $1`, [qid]);
        return qid;
      };
      const vOf = async (qid) => (await one(`select id::text v from question_versions where question_id = $1 and is_current`, [qid])).v;

      let year = 2080;
      /** a pattern of its own cycle (one pattern per cycle + tier) with sections [{ subject, name, group }] (1 question, 2 marks, −0.5) */
      const mkPattern = async (name, sections) => {
        const cycle = (await one(`insert into exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [qa, year++])).id;
        const pattern = (await one(`insert into exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, $2, 30, $3, $4) returning id::text id`, [cycle, name, sections.length, sections.length * 2])).id;
        const ids = [];
        for (const [i, s] of sections.entries()) {
          ids.push((await one(`insert into pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order, choice_group)
              values ($1, $2, $3, 1, 2, 0.5, $4, $5) returning id::text id`, [pattern, s.subject, s.name, i + 1, s.group ?? null])).id);
        }
        const k = await kindSql(one, 'SERIES');
        const tpl = (await one(`insert into mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type${k.cols}) values ($1, $2, $3, $4, $5, 'full_length'${k.vals}) returning id::text id`, [qa, cycle, pattern, `${name} template`, `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-template`])).id;
        return { cycle, pattern, ids, tpl };
      };
      let mocks = 0;
      const mkMock = async (tpl, medium) => (await one(`insert into mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status, medium) values ($1, $2, $2, 30, 0, 0, 'draft', $3) returning id::text id`, [tpl, `mm-qa-mock-${++mocks}`, medium])).id;
      const plan = (ids, req = 1) => JSON.stringify(ids.map((id) => ({ pattern_section_id: id, required: req })));
      const build = (m, p) => inSp(() => q(`select public.fn_mock_build($1, $2::jsonb) r`, [m, p]));
      const secsOf = (m) => q(`select ms.id::text id, ms.section_name n, ms.choice_group g, ms.num_questions k,
          (select count(*)::int from mock_questions mq where mq.mock_section_id = ms.id) b,
          (select array_agg(v.language order by mq.question_order) from mock_questions mq join question_versions v on v.id = mq.question_version_id where mq.mock_section_id = ms.id) langs,
          (select array_agg(v.question_id::text order by mq.question_order) from mock_questions mq join question_versions v on v.id = mq.question_version_id where mq.mock_section_id = ms.id) qids
          from mock_sections ms where ms.mock_test_id = $1 order by ms.section_order`, [m]);
      const counter = async (m, subjects) => Object.fromEntries((await q(`select subject_id::text s, in_medium, eligible from public.fn_mock_eligible_counts($1, $2::uuid[])`, [m, subjects])).map((r) => [r.s, r]));

      // P1: a non-LANGUAGE section A + a LANGUAGE section L
      const P1 = await mkPattern('MM QA pattern one', [{ subject: A, name: 'MM Section A' }, { subject: L, name: 'MM Section L' }]);

      // ---------- MM-1 an English mock's A section never gets the (older) Hindi question
      const mm1 = async () => {
        await pub(TA, 'hi'); // older
        await pub(TA, 'en');
        await pub(TL, 'hi');
        const m = await mkMock(P1.tpl, 'en');
        const r = await build(m, plan(P1.ids));
        const s = await secsOf(m);
        return { m, ok: r.ok && s.length === 2 && s[0].b === 1 && s[0].langs.every((l) => l === 'en'), detail: { msg: r.msg, s } };
      };
      const r1 = await mm1();
      chk('MM-1 an English-medium mock: the non-LANGUAGE section holds only English questions (an older Hindi one exists)', r1.ok, JSON.stringify(r1.detail));
      const nc1 = await inSp(async () => {
        await redefine('public.fn_mock_medium_fits(text,uuid,text)', [['        OR p_language = p_medium\n', '        OR true\n']]);
        return (await mm1()).ok;
      }, { undo: true });
      chk('NC-1 the medium filter removed → MM-1 FAILS', nc1.ok && nc1.v === false, JSON.stringify(nc1));

      // ---------- MM-3 the LANGUAGE section draws regardless of the medium
      const mm3 = async () => {
        const hiL = await pub(TL, 'hi');
        await pub(TA, 'en');
        const m = await mkMock(P1.tpl, 'en');
        const cnt = await counter(m, [L]);
        const any = (await one(`select count(distinct q.id)::int n from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
            join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
           where q.exam_id = $1 and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)`, [qa, L])).n;
        const r = await build(m, plan(P1.ids));
        const s = await secsOf(m);
        return { ok: r.ok && s.length === 2 && s[1].b === 1 && s[1].langs[0] === 'hi' && cnt[L].in_medium === any && any >= 1, detail: { msg: r.msg, s, cnt, any, hiL } };
      };
      const r3 = await mm3();
      chk('MM-3 a LANGUAGE section draws regardless of the medium: the English mock\'s L section holds the Hindi question; in_medium(L) = the any-language count', r3.ok, JSON.stringify(r3.detail));
      const nc3 = await inSp(async () => {
        await redefine('public.fn_mock_medium_fits(text,uuid,text)', [["        OR EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes r WHERE r.id = p_subject_id AND r.subject_type = 'LANGUAGE');", '        OR false;']]);
        return (await mm3()).ok;
      }, { undo: true });
      chk('NC-3 the LANGUAGE exemption removed → MM-3 FAILS', nc3.ok && nc3.v === false, JSON.stringify(nc3));

      // ---------- MM-2 the guard (direct inserts)
      const mm2 = async () => {
        await pub(TA, 'en');
        await pub(TL, 'en');
        const m = await mkMock(P1.tpl, 'en');
        const r = await build(m, plan(P1.ids));
        const s = await secsOf(m);
        const hiA = await vOf(await pub(TA, 'hi'));
        const enA = await vOf(await pub(TA, 'en'));
        const hiL = await vOf(await pub(TL, 'hi'));
        const ins = (sec, v) => inSp(() => q(`insert into mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 90 + $4, 2, 0.5)`, [m, sec, v, ++sp % 9]), { undo: true });
        const bad = await ins(s[0].id, hiA);
        const good = await ins(s[0].id, enA);
        const langOk = await ins(s[1].id, hiL);
        return { ok: r.ok && !bad.ok && /MOCK_MEDIUM_MISMATCH/.test(bad.msg) && good.ok && langOk.ok, detail: { build: r.msg || 'ok', bad: bad.msg || 'accepted', good: good.msg || 'accepted', lang: langOk.msg || 'accepted' } };
      };
      const r2 = await mm2();
      chk('MM-2 a Hindi version inserted into an English mock\'s non-LANGUAGE section → MOCK_MEDIUM_MISMATCH; English there / Hindi in the LANGUAGE section → accepted', r2.ok, JSON.stringify(r2.detail));
      const nc2 = await inSp(async () => {
        await redefine('public.fn_qf_guard_mock_question_version()', [["RAISE EXCEPTION 'MOCK_MEDIUM_MISMATCH", "RAISE NOTICE 'MOCK_MEDIUM_MISMATCH"]]);
        return (await mm2()).ok;
      }, { undo: true });
      chk('NC-2 the guard clause a no-op → MM-2 FAILS', nc2.ok && nc2.v === false, JSON.stringify(nc2));

      // ---------- MM-4 medium NULL builds exactly as 161 (same fixture, the 161 builder restored in an undone savepoint)
      const P4 = await mkPattern('MM QA pattern null', [{ subject: B, name: 'MM Section B' }]);
      await pub(TB, 'hi');
      await pub(TB, 'en');
      await pub(TB, 'hi');
      const pick = async () => {
        const m = await mkMock(P4.tpl, null);
        const r = await build(m, plan(P4.ids, 3));
        const t = await one(`select total_questions tq, total_marks::text tm from mock_tests where id = $1`, [m]);
        return { ok: r.ok, msg: r.msg, qs: (await mockQs(m)).map((x) => [x.section_order, x.question_order, x.v, x.m, x.n]), t };
      };
      const with161 = await inSp(async () => { await c.query(BUILD_161); return pick(); }, { undo: true });
      const with163 = await inSp(pick, { undo: true });
      chk('MM-4 medium NULL builds exactly as 161: the same questions (every language, oldest first), order, marks and totals',
        with161.ok && with163.ok && with161.v.ok && with163.v.ok && JSON.stringify(with161.v.qs) === JSON.stringify(with163.v.qs) && with163.v.qs.length === 3 && JSON.stringify(with161.v.t) === JSON.stringify(with163.v.t),
        JSON.stringify({ with161, with163 }));

      // ---------- MM-5 the medium lock
      const P5 = await mkPattern('MM QA pattern lock', [{ subject: A, name: 'MM Lock A' }]);
      const mm5 = async () => {
        await pub(TA, 'en');
        const m = await mkMock(P5.tpl, 'en');
        const before1 = await inSp(() => q(`update mock_tests set medium = 'hi' where id = $1`, [m]));
        const before2 = await inSp(() => q(`update mock_tests set medium = null where id = $1`, [m]));
        const before3 = await inSp(() => q(`update mock_tests set medium = 'en' where id = $1`, [m]));
        const r = await build(m, plan(P5.ids));
        const after1 = await inSp(() => q(`update mock_tests set medium = 'hi' where id = $1`, [m]), { undo: true });
        const after2 = await inSp(() => q(`update mock_tests set medium = null where id = $1`, [m]), { undo: true });
        const other = await inSp(() => q(`update mock_tests set title = 'mm lock renamed' where id = $1`, [m]), { undo: true });
        const locked = (x) => !x.ok && /MEDIUM_LOCKED/.test(x.msg);
        return { ok: before1.ok && before2.ok && before3.ok && r.ok && locked(after1) && locked(after2) && other.ok, detail: { before: [before1.msg || 'ok', before2.msg || 'ok', before3.msg || 'ok'], build: r.msg || 'ok', after: [after1.msg || 'changed', after2.msg || 'changed'], other: other.msg || 'ok' } };
      };
      const r5 = await mm5();
      chk('MM-5 medium before build → changes (en → hi → NULL → en); after build → MEDIUM_LOCKED (to hi and to NULL); another column still updates', r5.ok, JSON.stringify(r5.detail));
      const nc4 = await inSp(async () => {
        await redefine('public.fn_mock_tests_medium_lock()', [["RAISE EXCEPTION 'MEDIUM_LOCKED", "RAISE NOTICE 'MEDIUM_LOCKED"]]);
        return (await mm5()).ok;
      }, { undo: true });
      chk('NC-4 the lock a no-op → MM-5 FAILS', nc4.ok && nc4.v === false, JSON.stringify(nc4));

      // ---------- MM-6 short per medium (the counter = independent counts)
      const indep = async (m, medium, subject, isLang) => one(`select
          count(distinct q.id)::int in_medium,
          count(distinct q.id) filter (where not exists (
              select 1 from mock_questions mq join question_versions ov on ov.id = mq.question_version_id join mock_tests om on om.id = mq.mock_test_id
                join mock_templates ot on ot.id = om.template_id left join exam_patterns op on op.id = ot.pattern_id left join exam_cycles oc on oc.id = op.exam_cycle_id
               where ov.question_id = q.id and om.id <> $1 and om.is_dynamic is not true and om.medium is not distinct from $2::text and coalesce(oc.exam_id, ot.exam_id) = $3
                 and ${FULL_SERIES_SQL('om', 'ot')})
            or not exists (select 1 from mock_tests sm join mock_templates st on st.id = sm.template_id where sm.id = $1 and ${FULL_SERIES_SQL('sm', 'st')}))::int eligible
          from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
          join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
         where q.exam_id = $3 and t.root_subject_id = $4 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)
           and ($2::text is null or v.language = $2::text or $5::boolean)`, [m, medium, qa, subject, isLang]);
      const P6 = await mkPattern('MM QA pattern short', [{ subject: A, name: 'MM Short A' }]);
      const m6 = { en: await mkMock(P6.tpl, 'en'), hi: await mkMock(P6.tpl, 'hi'), none: await mkMock(P6.tpl, null) };
      const cmp = {};
      for (const [k, m] of Object.entries(m6)) {
        const got = (await counter(m, [A]))[A];
        const want = await indep(m, k === 'none' ? null : k, A, false);
        cmp[k] = { got, want, same: got.in_medium === want.in_medium && got.eligible === want.eligible };
      }
      const hiNeed = cmp.hi.want.eligible + 1;
      const short6 = await build(m6.hi, plan(P6.ids, hiNeed));
      const w6 = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [m6.hi])).n;
      chk('MM-6 short per medium: the counter (in_medium, eligible) = independent counts for an en / hi / NULL mock; a hi mock needing one more than its Hindi pool → MOCK_SHORT with the Hindi count; nothing written',
        Object.values(cmp).every((x) => x.same) && cmp.en.want.in_medium !== cmp.hi.want.in_medium && !short6.ok && /MOCK_SHORT/.test(short6.msg) && /MM Short A/.test(short6.msg) && short6.msg.includes(`"eligible": ${cmp.hi.want.eligible}`) && w6 === 0,
        JSON.stringify({ cmp, short: short6.msg, w6 }));

      // ---------- MM-7 choice groups (161) on a Hindi-medium mock
      const P7 = await mkPattern('MM QA pattern group', [{ subject: A, name: 'MM Group N' }, { subject: B, name: 'MM Group G1', group: 'lang' }, { subject: L, name: 'MM Group G2', group: 'lang' }]);
      await pub(TA, 'hi');
      await pub(TB, 'hi');
      await pub(TL, 'en'); // a LANGUAGE member: any language
      const m7 = await mkMock(P7.tpl, 'hi');
      const b7 = await build(m7, plan(P7.ids));
      const s7 = await secsOf(m7);
      const t7 = await one(`select total_questions tq, total_marks::text tm from mock_tests where id = $1`, [m7]);
      const S7 = Object.fromEntries(s7.map((x) => [x.n, x]));
      // the LANGUAGE member's expected question, computed independently with NO language filter: the oldest published,
      // servable question of subject L in this exam that no other mock of this exam + medium holds (Q7)
      const exp7 = await one(`with x as (select cy.exam_id e from mock_tests m join mock_templates mt on mt.id = m.template_id join exam_patterns p on p.id = mt.pattern_id join exam_cycles cy on cy.id = p.exam_cycle_id where m.id = $1)
        select q.id::text id, v.language l from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
          join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
         where q.exam_id = (select e from x) and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)
           and not public.fn_mock_question_used_elsewhere($1, (select e from x), 'hi', q.id)
         order by q.created_at, q.id limit 1`, [m7, L]).catch((e) => ({ id: null, l: null, err: e.code || e.message }));
      const langsL = (await q(`select distinct v.language l from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
          join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED' where t.root_subject_id = $1 and q.status = 'published'`, [L])).map((r) => r.l).sort().join();
      const none7 = await inSp(() => q(`insert into test_attempts (user_id, mock_test_id, status, started_at, chosen_section_ids) values ($1, $2, 'in_progress', now(), null)`, [student, m7]), { undo: true });
      let r7 = { ok: false, detail: { build: b7.msg, s7 } };
      if (b7.ok && S7['MM Group G1'] && S7['MM Group G2']) {
        const att = (await one(`insert into test_attempts (user_id, mock_test_id, status, started_at, chosen_section_ids) values ($1, $2, 'in_progress', now(), $3::uuid[]) returning id::text id`, [student, m7, [S7['MM Group G1'].id]])).id;
        const mqOf = async (secId) => (await one(`select id::text id from mock_questions where mock_section_id = $1 limit 1`, [secId])).id;
        const ANSWER = `insert into public.attempt_answers (attempt_id, mock_question_id, selected_option_key, is_marked_for_review, time_spent_seconds, updated_at) values ($1, $2, 'B', false, 5, now())`;
        const aN = await as(...STUDENT, ANSWER, [att, await mqOf(S7['MM Group N'].id)]);
        const a1 = await as(...STUDENT, ANSWER, [att, await mqOf(S7['MM Group G1'].id)]);
        const a2 = await as(...STUDENT, ANSWER, [att, await mqOf(S7['MM Group G2'].id)]);
        r7 = {
          ok: s7.map((x) => x.g).join() === ',lang,lang' && s7.every((x) => x.b === 1) && S7['MM Group N'].langs[0] === 'hi' && S7['MM Group G1'].langs[0] === 'hi' && S7['MM Group G2'].qids[0] === exp7.id && langsL === 'en,hi'
            && t7.tq === 2 && Number(t7.tm) === 4 && aN.ok && aN.v === 1 && a1.ok && a1.v === 1 && !a2.ok && a2.code === '42501' && !none7.ok && /CHOICE_REQUIRED/.test(none7.msg),
          detail: { exp7, langsL, s7, t7, n: aN.code || aN.v, g1: a1.code || a1.v, g2: a2.code || a2.v, none: none7.msg || 'accepted' },
        };
      }
      chk('MM-7 choice groups on a Hindi mock: built (G1 / G2 grouped, Hindi in N / G1; the LANGUAGE member = the oldest eligible L question of ANY language, computed without a language filter, with both en + hi in the pool), totals 2 / 4; G1 chosen → answers in N + G1 written, G2 → 42501; no choice → CHOICE_REQUIRED', r7.ok, JSON.stringify(r7.detail));

      // ---------- MM-8 Q7 no reuse (per exam + medium)
      const P8 = await mkPattern('MM QA pattern reuse', [{ subject: B, name: 'MM Reuse B' }]);
      const mm8 = async () => {
        await pub(TB, 'en');
        await pub(TB, 'en');
        const m1 = await mkMock(P8.tpl, 'en');
        const b1 = await build(m1, plan(P8.ids));
        const m2 = await mkMock(P8.tpl, 'en');
        const b2 = await build(m2, plan(P8.ids));
        const q1 = (await secsOf(m1))[0]?.qids ?? [];
        const q2 = (await secsOf(m2))[0]?.qids ?? [];
        const m3 = await mkMock(P8.tpl, 'en');
        const left = (await indep(m3, 'en', B, false)).eligible;
        const b3 = await build(m3, plan(P8.ids, left + 1));
        const w3 = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [m3])).n;
        // the rule is per exam + medium: m1's question is not "used" for a NULL-medium mock of the exam, nor for another exam
        const mNull = await mkMock(P8.tpl, null);
        const usedEn = (await one(`select public.fn_mock_question_used_elsewhere($1, $2, 'en', $3) u`, [m3, qa, q1[0] ?? null])).u;
        const usedNull = (await one(`select public.fn_mock_question_used_elsewhere($1, $2, null, $3) u`, [mNull, qa, q1[0] ?? null])).u;
        const usedOther = (await one(`select public.fn_mock_question_used_elsewhere($1, (select id from exams where id <> $2 order by slug limit 1), 'en', $3) u`, [m3, qa, q1[0] ?? null])).u;
        return {
          ok: b1.ok && b2.ok && q1.length === 1 && q2.length === 1 && !q2.some((x) => q1.includes(x)) && !b3.ok && /MOCK_SHORT/.test(b3.msg) && w3 === 0
            && usedEn === true && usedNull === false && usedOther === false,
          detail: { b1: b1.msg || 'ok', b2: b2.msg || 'ok', q1, q2, left, b3: b3.msg || 'BUILT', w3, usedEn, usedNull, usedOther },
        };
      };
      const r8 = await mm8();
      chk('MM-8 Q7: a second English mock gets no question of the first; a third needing one more than the unused pool → MOCK_SHORT (never reuses), nothing written; per exam + medium (NULL group / another exam unaffected)', r8.ok, JSON.stringify(r8.detail));
      const nc5 = await inSp(async () => {
        await redefine('public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)', [['           AND om.id <> p_mock_test_id\n', '           AND false\n']]);
        return (await mm8()).ok;
      }, { undo: true });
      chk('NC-5 the no-reuse exclusion removed → MM-8 FAILS', nc5.ok && nc5.v === false, JSON.stringify(nc5));

      // ---------- MM-9 Q7 scope: the FULL series only, both ways — the Daily Mock reuses, and is never counted as "used"
      const P9 = await mkPattern('MM QA pattern weekday', [{ subject: B, name: 'MM Weekday B' }]);
      let dailies = 0;
      // a Daily Mock day as AdminService.saveAdminDailyMockDay writes it (template <exam>-daily-<day>, mock <…>-mock), on
      // a full_length template (a "full_mock" day — the case a test_type filter alone would get wrong)
      const mkDaily = async (medium) => {
        const tag = `mm-qa-${++dailies}-${substrRand()}`;
        const k = await kindSql(one, 'DAILY', 1); // a Monday Daily Mock day, as the admin writes it (193)
        const tpl = (await one(`insert into mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type${k.cols}) values ($1, $2, $3, $4, $5, 'full_length'${k.vals}) returning id::text id`,
          [qa, P9.cycle, P9.pattern, `MM QA Daily ${dailies}`, `${tag}-daily-monday`])).id;
        return (await one(`insert into mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status, medium) values ($1, $2, $3, 30, 0, 0, 'draft', $4) returning id::text id`,
          [tpl, `MM QA Daily ${dailies} Mock`, `${tag}-daily-monday-mock`, medium])).id;
      };
      const mm9 = async () => {
        await pub(TB, 'en');
        await pub(TB, 'en');
        // a full NULL-medium mock takes one question (the oldest of the NULL group's unused pool)
        const full = await mkMock(P9.tpl, null);
        const bf = await build(full, plan(P9.ids));
        const fq = (await secsOf(full))[0]?.qids ?? [];
        // the whole eligible pool of subject B in the exam (every language, NO reuse filter) — the daily needs all of it
        const pool = (await indep(full, null, B, false)).in_medium;
        const daily = await mkDaily(null);
        const series = (await one(`select public.fn_mock_in_full_series($1) f, public.fn_mock_in_full_series($2) d`, [full, daily]));
        const bd = await build(daily, plan(P9.ids, pool));
        const dq = (await secsOf(daily))[0]?.qids ?? [];
        // the other way: the daily's questions are not "used" for a full mock; only the full mock's one is
        const full2 = await mkMock(P9.tpl, null);
        const c2 = (await counter(full2, [B]))[B];
        const onlyDaily = dq.find((x) => !fq.includes(x)) ?? null;
        const used = await one(`select public.fn_mock_question_used_elsewhere($1, $2, null, $3) fq, public.fn_mock_question_used_elsewhere($1, $2, null, $4) dq,
            public.fn_mock_question_used_elsewhere($5, $2, null, $3) daily_side`, [full2, qa, fq[0] ?? null, onlyDaily, daily]);
        const b2 = await build(full2, plan(P9.ids, pool));
        const w2 = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [full2])).n;
        return {
          ok: bf.ok && fq.length === 1 && series.f === true && series.d === false && bd.ok && dq.length === pool && dq.includes(fq[0]) && pool >= 2
            && c2.eligible === pool - 1 && used.fq === true && used.dq === false && used.daily_side === false
            && !b2.ok && /MOCK_SHORT/.test(b2.msg) && w2 === 0,
          detail: { full: bf.msg || 'ok', fq, pool, series, daily: bd.msg || 'BUILT', dq: dq.length, holdsFullQ: dq.includes(fq[0]), c2, used, full2: b2.msg || 'BUILT', w2 },
        };
      };
      const r9 = await mm9();
      chk('MM-9 Q7 full series only: a Daily Mock (full_length daily template) builds from the whole pool incl. a question of a full mock (reuse allowed); its questions are not "used" for a full mock; a full mock needing the whole pool → MOCK_SHORT; fn_mock_in_full_series full / daily = true / false', r9.ok, JSON.stringify(r9.detail));
      const nc6 = await inSp(async () => {
        await redefine('public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)', [
          ['    SELECT public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS (', '    SELECT true AND EXISTS ('],
          ['           AND public.fn_mock_in_full_series(om.id));', '           AND true);'],
        ]);
        return (await mm9()).ok;
      }, { undo: true });
      chk('NC-6 the full-series scope removed from the no-reuse rule → MM-9 FAILS', nc6.ok && nc6.v === false, JSON.stringify(nc6));

      // ---------- MM-10 the public exam-page read carries the medium (PAY-1 path; anon, no service role)
      const P10 = await mkPattern('MM QA pattern public', [{ subject: A, name: 'MM Public A' }]);
      const mm10 = async () => {
        await pub(TA, 'hi');
        const pubM = await mkMock(P10.tpl, 'hi');
        const bp = await build(pubM, plan(P10.ids));
        const up = await inSp(() => q(`update mock_tests set status = 'published', published_at = now() where id = $1`, [pubM]));
        const draftM = await mkMock(P10.tpl, 'en');
        const list = await asRows('anon', { role: 'anon' }, `select id::text id, medium from public.fn_public_exam_mocks($1)`, [qa]);
        const direct = await asRows('anon', { role: 'anon' }, `select medium from public.mock_tests limit 1`, []);
        const row = list.ok ? list.v.find((r) => r.id === pubM) : null;
        const lastCol = list.ok ? list.fields[list.fields.length - 1] : null;
        return {
          ok: bp.ok && up.ok && list.ok && Boolean(row) && row.medium === 'hi' && lastCol === 'medium' && !list.v.some((r) => r.id === draftM) && !direct.ok && direct.code === '42501',
          detail: { build: bp.msg || 'ok', publish: up.msg || 'ok', list: list.ok ? `${list.v.length} row(s), last column ${lastCol}` : list.code, medium: row ? row.medium : 'not listed', draftListed: list.ok ? list.v.some((r) => r.id === draftM) : null, direct: direct.code || 'readable' },
        };
      };
      const r10 = await mm10();
      chk('MM-10 anon reads a published static mock\'s medium through fn_public_exam_mocks (last column); a draft mock is never listed; mock_tests itself stays unreadable for anon (42501)', r10.ok, JSON.stringify(r10.detail));
      const nc7 = await inSp(async () => {
        await redefine(PUBLIC_LIST, [["       AND m.status = 'published'\n", '']]);
        return (await mm10()).ok;
      }, { undo: true });
      chk('NC-7 the published filter removed from fn_public_exam_mocks → MM-10 FAILS', nc7.ok && nc7.v === false, JSON.stringify(nc7));

      // ---------- MM-4b the mocks that existed before the run
      const changed = [];
      // VACUOUS-GUARD (owner 2026-12-10): after CONTENT-PURGE-1 no mock exists before the run — the gate's own PUBLISHED
      // fixture mocks join the set (fingerprinted now, same never-rebuilt / unchanged rule); MM-4b fails on 0 checked
      const own = await q(`select id::text id, slug from mock_tests where slug like 'mm-qa-mock-%' and status = 'published' order by slug`);
      for (const m of own) before[m.id] = md5(await mockQs(m.id));
      const checked = [...existing, ...own];
      for (const m of checked) {
        const r = await inSp(() => q(`select public.fn_mock_build($1, '[{"pattern_section_id":"00000000-0000-0000-0000-000000000000","required":1}]'::jsonb) r`, [m.id]), { undo: true });
        if (r.ok && r.v[0].r.state !== 'ALREADY_BUILT') changed.push(`${m.slug}: ${r.v[0].r.state}`);
        if (md5(await mockQs(m.id)) !== before[m.id]) changed.push(`${m.slug}: questions changed`);
      }
      const incomplete = (await q(`select slug from mock_tests m where m.status = 'published' and not m.is_dynamic and not (public.fn_mock_build_state(m.id) ->> 'complete')::boolean`)).map((r) => r.slug);
      chk(`MM-4b the ${existing.length} mock(s) that existed + the gate's ${own.length} published fixture mock(s): questions unchanged, never rebuilt; every published static mock complete`,
        checked.length > 0 && own.length > 0 && changed.length === 0 && incomplete.length === 0, JSON.stringify({ checked: checked.length, changed, incomplete }));
    });
  } catch (e) {
    chk('MOCK-MEDIUM-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nMOCK-MEDIUM-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
