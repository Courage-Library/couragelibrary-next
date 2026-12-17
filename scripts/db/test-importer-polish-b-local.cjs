#!/usr/bin/env node
/**
 * IMPORTER-POLISH-B — LOCAL-PG gate for migration 174 (exam date + shift of a past paper, the time-sensitive flag).
 * Runs ONLY against the throwaway local PostgreSQL on 127.0.0.1 (scripts/db/local-pg.cjs, 173 applied, 174 NOT applied or rolled
 * back); the project database is never contacted. Every scenario applies 174 inside its own transaction and ROLLS IT BACK.
 *   D-1  applies on the live definitions; a second apply is refused; the freeze check keeps its md5; the preflight refuses a text shift
 *   D-2  import: exam date, shift and flag stored; shift "2" and "Shift 2" both become 2
 *   D-3  OLD BEHAVIOUR: an import without the new fields stores exactly what it stored before 174 (+ null date, flag false)
 *   D-4  refused by the database too: shift 0, 7, "morning"; a date in the future, of another year, not YYYY-MM-DD; a flag that is no boolean
 *   D-5  a never-published draft: an edit changes question_sources AT ONCE; a cleared past paper removes the row
 *   D-6  OLD BEHAVIOUR: an edit whose authoring data has no "sourceType" leaves question_sources alone
 *   D-7  a revision of a PUBLISHED question changes nothing in question_sources; a REJECTED revision leaves it (and the tag) unchanged
 *   D-8  the row changes only when the revision is PUBLISHED; other columns of the row stay; a cleared past paper then removes it
 *   D-9  OLD BEHAVIOUR: the first publish of a question never writes question_sources
 *   D-10 servable: a normal published version is served; the same one flagged is not; flag off → served again; a version with a bad
 *        answer key is not served whatever the flag (the 087 rule is not loosened)
 *   D-11 selection: fn_mock_eligible_counts, fn_generate_custom_practice_session's PYQ query and the mock_questions guard
 *   D-12 the rollback restores the five definitions (md5) and refuses while a flag or an exam date exists
 *   N-*  negative controls: 174 with one part taken out must FAIL the named check
 * Usage: node scripts/db/test-importer-polish-b-local.cjs [--port=54329]
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54329);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261217000174_past_paper_details.sql');
const ROLL = read('docs/database/rollback/174_rollback.sql');
const FREEZE_MD5 = 'd0ed49f682fd6ee8d91502be28f3ae45';

let passed = 0;
let failed = 0;
let collect = null; // negative controls: failing check names go here instead of the report
const check = (name, ok, detail = '') => {
  if (collect) {
    if (!ok) collect.push(name.split(' ')[0]);
    return;
  }
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 500)}`}`);
};

(async () => {
  const c = new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const err = async (s, p) => {
    await c.query('SAVEPOINT x');
    try {
      await c.query(s, p);
      await c.query('RELEASE SAVEPOINT x');
      return null;
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT x');
      return e.message;
    }
  };
  let sql = MIG;
  const scenario = async (name, fn, { with174 = true } = {}) => {
    await safeBegin(c);
    try {
      if (with174) await c.query(sql);
      await fn();
    } catch (e) {
      check(name, false, e.message);
    } finally {
      await c.query('ROLLBACK');
    }
  };
  // exams, topics: real (non-personal) rows; the actor is not a real user locally, so foreign keys are off for the write only
  const [topic] = await q(`select t.id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' order by t.id limit 1`);
  const exams = await q(`select e.id, e.slug, e.title from public.exams e join public.exam_categories ec on ec.id = e.category_id where not ec.is_internal and not e.require_subtopic_on_publish order by e.slug limit 2`);
  const [A, B] = exams;
  const [{ y }] = await q(`select extract(year from now())::int y`);
  const actor = '00000000-0000-4000-8000-0000000000aa';
  // replica mode switches triggers and foreign keys off for these writes; the freeze check itself is covered by the QF1 live gates
  const call = async (s, p) => {
    await c.query('SET LOCAL session_replication_role = replica');
    const e = await err(s, p);
    await c.query('SET LOCAL session_replication_role = origin');
    return e;
  };
  const item = (over = {}) => ({
    client_ref: 'r1', stem: 'Which word means the same as “brief”?', difficulty: 'medium', language: 'en',
    options: ['short', 'long', 'wide', 'tall'].map((text, i) => ({ key: 'ABCD'[i], text })),
    correct_key: 'A', explanation_md: 'Brief means lasting a short time, so “short” is the right option.', source_type: 'ORIGINAL', authoring_metadata: {}, ...over,
  });
  const day = `${y - 1}-10-22`;
  const PAPER = { exam_id: A.id, exam_slug: A.slug, year: y - 1, tier: 'Tier 1', shift: '2', exam_date: day };
  const META = { sourceType: 'PYQ', pyq: { examSlug: A.slug, year: y - 1, tier: 'Tier 1', shift: '2', examDate: day, reference: 'r' } };
  const pyqItem = (pyq = {}, over = {}) => item({ source_type: 'PYQ', pyq: { ...PAPER, ...pyq }, authoring_metadata: META, ...over });
  const imp = (it) => call('select public.fn_import_question_drafts($1::jsonb, $2::uuid)', [JSON.stringify({ origin: 'CSV_IMPORT', contract_version: 'v', target_topic_id: topic.id, target_exam_id: A.id, items: [it] }), actor]);
  const must = (e) => {
    if (e) throw new Error(e);
  };
  const versions = () => q('select * from public.question_versions order by version_number');
  const source = async () => (await q(`select exam_name, year, shift::text shift, tier_stage, to_jsonb(s)->>'exam_date' exam_date, paper_code from public.question_sources s`));
  const edit = (id, meta, over = {}) => call('select public.fn_update_question_draft($1::uuid,$2::uuid,$3::jsonb)', [id, actor, JSON.stringify({ ...item(over), ...(meta ? { authoring_metadata: meta } : {}) })]);
  const revise = (qid, meta, over = {}) => call('select public.fn_create_question_revision($1::uuid,$2::uuid,$3::jsonb)', [qid, actor, JSON.stringify({ ...item({ stem: 'Which word is closest in meaning to “brief”?', ...over }), authoring_metadata: meta })]);
  const set = async (id, status) => {
    await c.query('SET LOCAL session_replication_role = replica');
    await c.query('update public.question_versions set lifecycle_status = $2 where id = $1', [id, status]);
    await c.query('SET LOCAL session_replication_role = origin');
  };
  const publish = async (id) => {
    await set(id, 'APPROVED');
    return call('select public.fn_publish_question_version($1::uuid,$2::uuid)', [id, actor]);
  };
  /** one imported past paper, published → its ids */
  const published = async () => {
    must(await imp(pyqItem()));
    const [v] = await versions();
    must(await publish(v.id));
    return v;
  };
  const changed = { sourceType: 'PYQ', pyq: { examSlug: B.slug, year: y - 2, tier: null, shift: '3', examDate: `${y - 2}-11-05`, reference: 'r2' } };
  const was = { exam_name: A.title, year: y - 1, shift: '2', tier_stage: 'Tier 1', exam_date: day, paper_code: null };
  const becomes = { exam_name: B.title, year: y - 2, shift: '3', tier_stage: null, exam_date: `${y - 2}-11-05`, paper_code: null };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const SCENARIOS = {
    'D-2': async () => {
      must(await imp(pyqItem({}, { time_sensitive: true })));
      must(await imp(pyqItem({ shift: 'Shift 2' }, { stem: 'A second question?' })));
      const s = await source();
      const flags = await q('select time_sensitive from public.questions order by time_sensitive');
      check('D-2 import stores exam date, shift and flag; "Shift 2" is 2', s.length === 2 && s.every((r) => eq(r, was)) && eq(flags.map((f) => f.time_sensitive), [false, true]), JSON.stringify({ s, flags }));
    },
    'D-4': async () => {
      const next = `${y + 1}-01-05`;
      const cases = { 'shift 0': { shift: '0' }, 'shift 7': { shift: '7' }, 'shift text': { shift: 'morning' }, future: { year: y, exam_date: next }, 'other year': { exam_date: `${y - 3}-10-22` }, format: { exam_date: '22/10/2025' } };
      const through = [];
      for (const [k, v] of Object.entries(cases)) if (!/QF_PYQ_INVALID/.test((await imp(pyqItem(v))) || '')) through.push(k);
      if (!/QF_ITEM_INVALID/.test((await imp(item({ time_sensitive: 'yes' }))) || '')) through.push('flag');
      const nextYear = await imp(pyqItem({ year: y - 2, exam_date: `${y - 1}-01-10` }));
      check('D-4 wrong shift, date or flag refused; a paper held in January of the next year accepted', through.length === 0 && !nextYear, JSON.stringify({ through, nextYear }));
    },
    'D-5': async () => {
      must(await imp(pyqItem()));
      const [v] = await versions();
      must(await edit(v.id, changed));
      const now = await source();
      const bad = await edit(v.id, { ...changed, pyq: { ...changed.pyq, shift: '9' } });
      must(await edit(v.id, { sourceType: 'ORIGINAL', pyq: null }));
      const cleared = await source();
      must(await edit(v.id, changed));
      const back = await source();
      check('D-5 a never-published draft updates question_sources at once; cleared → removed; set again → back', eq(now, [becomes]) && /QF_PYQ_INVALID/.test(bad || '') && cleared.length === 0 && eq(back, [becomes]), JSON.stringify({ now, bad, cleared, back }));
    },
    'D-6': async () => {
      must(await imp(pyqItem()));
      const [v] = await versions();
      must(await edit(v.id, { clientRef: 'old' }));
      must(await edit(v.id, null));
      check('D-6 old behaviour: an edit without a past paper in its authoring data leaves question_sources alone', eq(await source(), [was]), JSON.stringify(await source()));
    },
    'D-7': async () => {
      const v = await published();
      must(await revise(v.question_id, changed));
      const draft = await source();
      const rev = (await versions())[1];
      must(await edit(rev.id, { ...changed, pyq: { ...changed.pyq, shift: '1' } }, { stem: 'Which word is closest in meaning to “brief”?' }));
      const edited = await source();
      await set(rev.id, 'REJECTED');
      const rejected = await source();
      check('D-7 a revision of a published question, its edit and its rejection leave question_sources unchanged', [draft, edited, rejected].every((s) => eq(s, [was])), JSON.stringify({ draft, edited, rejected }));
      const bad = await revise(v.question_id, { ...changed, pyq: { ...changed.pyq, examSlug: 'no-such-exam' } });
      check('D-7 a revision with an unknown past-paper exam is refused when it is made, not at publish', /QF_PYQ_INVALID/.test(bad || ''), bad || 'accepted');
    },
    'D-8': async () => {
      const v = await published();
      await c.query(`update public.question_sources set paper_code = 'P1'`);
      must(await revise(v.question_id, changed));
      const before = await source();
      must(await publish((await versions())[1].id));
      const after = await source();
      must(await revise(v.question_id, { sourceType: 'ORIGINAL', pyq: null }, { stem: 'A third wording of the question?' }));
      const waiting = await source();
      must(await publish((await versions())[2].id));
      const cleared = await source();
      check('D-8 a published question changes only when its revision is published; a cleared past paper then goes', eq(before, [{ ...was, paper_code: 'P1' }]) && eq(after, [{ ...becomes, paper_code: 'P1' }]) && eq(waiting, after) && cleared.length === 0, JSON.stringify({ before, after, waiting, cleared }));
    },
    'D-9': async () => {
      must(await imp(pyqItem()));
      await c.query(`update public.question_sources set year = 1999`); // a value only a write would change
      must(await publish((await versions())[0].id));
      check('D-9 old behaviour: the first publish never writes question_sources', (await source())[0].year === 1999, JSON.stringify(await source()));
    },
    'D-10': async () => {
      const v = await published();
      const ok = async () => (await q('select public.fn_qf_version_is_servable($1) s', [v.id]))[0].s;
      const normal = await ok();
      await c.query('update public.questions set time_sensitive = true');
      const flagged = await ok();
      const key = (await q('select public.fn_qf_version_key_problem($1) p', [v.id]))[0].p;
      await c.query('update public.questions set time_sensitive = false');
      const again = await ok();
      await c.query('SET LOCAL session_replication_role = replica');
      await c.query('delete from public.question_options where question_version_id = $1 and option_key = $2', [v.id, 'A']);
      await c.query('SET LOCAL session_replication_role = origin');
      const broken = await ok();
      check('D-10 served; flagged → not served (its key is fine); flag off → served; a bad key → never served', normal === true && flagged === false && key === null && again === true && broken === false, JSON.stringify({ normal, flagged, key, again, broken }));
    },
    'D-11': async () => {
      const v = await published();
      const pyq = async () => (await q(`select count(distinct qv.id)::int n from public.question_sources qs join public.questions q on q.id = qs.question_id
         join public.question_versions qv on qv.question_id = q.id and qv.is_current and qv.lifecycle_status = 'PUBLISHED'
        where qs.source_type = 'PYQ' and q.status = 'published' and public.fn_qf_version_is_servable(qv.id)`))[0].n;
      const guard = async () => (await err(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order) values (gen_random_uuid(), gen_random_uuid(), $1, 1)`, [v.id])) || '';
      const before = [await pyq(), /QF_INVALID_KEY_IN_TEST/.test(await guard())];
      await c.query('update public.questions set time_sensitive = true');
      const after = [await pyq(), /QF_INVALID_KEY_IN_TEST/.test(await guard())];
      check('D-11 selected before the flag, never after: the practice PYQ query and the guard on mock_questions', eq(before, [1, false]) && eq(after, [0, true]), JSON.stringify({ before, after }));
    },
  };

  await scenario('D-1', async () => {
    const [{ m }] = await q(`select md5(pg_get_functiondef('public.fn_qf_enforce_question_version_integrity()'::regprocedure)) m`);
    const again = await err(MIG);
    check('D-1 applies on the live definitions; the freeze check is unchanged; a second apply is refused', m === FREEZE_MD5 && /174_PREFLIGHT/.test(again || ''), again || m);
  });
  await scenario('D-1', async () => {
    await c.query('SET LOCAL session_replication_role = replica');
    await c.query(`insert into public.question_sources (question_id, exam_name, year, shift) values (gen_random_uuid(), 'x', 2024, 'Morning')`);
    await c.query('SET LOCAL session_replication_role = origin');
    const refused = await err(MIG);
    check('D-1 the preflight refuses while a stored shift is not a number 1-6', /a stored shift is not a number/.test(refused || ''), refused || 'accepted');
  }, { with174: false });
  // D-3: the same two imports before and after 174
  const snapshot = async () => {
    must(await imp(item()));
    must(await imp(pyqItem({ shift: null, exam_date: undefined }, { stem: 'An old-format past paper question?', authoring_metadata: { sourceType: 'PYQ' } })));
    return JSON.stringify(await q(`select (to_jsonb(q) - 'id' - 'created_at' - 'updated_at' - 'time_sensitive') q, (to_jsonb(v) - 'id' - 'question_id' - 'created_at' - 'updated_at') v, (to_jsonb(s) - 'id' - 'question_id' - 'created_at' - 'exam_date') s, coalesce((to_jsonb(q)->>'time_sensitive')::boolean, false) flag, to_jsonb(s)->>'exam_date' d
        from public.questions q join public.question_versions v on v.question_id = q.id left join public.question_sources s on s.question_id = q.id order by v.question_text`));
  };
  let before = null;
  await scenario('D-3', async () => { before = await snapshot(); }, { with174: false });
  SCENARIOS['D-3'] = async () => {
    const after = await snapshot();
    check('D-3 old behaviour: an import without the new fields stores the same rows as before 174; no date, flag false', before !== null && after === before, `${before} ≠ ${after}`);
  };
  for (const k of Object.keys(SCENARIOS).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))) await scenario(k, SCENARIOS[k]);

  await scenario('D-12', async () => {
    const e = await err(ROLL);
    const again = e ? 'not tried' : await err(MIG);
    check('D-12 the rollback restores the five definitions and the columns; 174 applies again', !e && !again, JSON.stringify({ e, again }));
    must(await imp(pyqItem()));
    const dated = await err(ROLL);
    await c.query('update public.question_sources set exam_date = null');
    await c.query('update public.questions set time_sensitive = true');
    const flagged = await err(ROLL);
    await c.query('update public.questions set time_sensitive = false');
    const ok = await err(ROLL);
    const kept = (await q('select shift from public.question_sources'))[0].shift;
    check('D-12 it refuses while an exam date or a flag would be lost; the shift goes back to text', /exam date/.test(dated || '') && /time-sensitive/.test(flagged || '') && !ok && kept === '2', JSON.stringify({ dated, flagged, ok, kept }));
  });

  // negative controls: one part of 174 taken out → exactly the named checks fail
  const without = (from, to) => {
    const n = MIG.split(from).length - 1;
    if (n < 1) throw new Error(`control text not found: ${from.slice(0, 60)}`);
    return MIG.split(from).join(to);
  };
  const fn = (name) => MIG.slice(MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`), MIG.indexOf('\n-- ----', MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`)));
  const inFn = (name, from, to) => {
    const body = fn(name);
    if (!body.includes(from)) throw new Error(`control text not in ${name}`);
    return MIG.replace(body, () => body.split(from).join(to));
  };
  const EVER = `(pv.published_at IS NOT NULL OR pv.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED'))`;
  const CONTROLS = [
    ['N-1 the flag is not in the servable check', without('AND q.time_sensitive)', 'AND false)'), ['D-10', 'D-11']],
    ['N-2 the servable check forgets the answer key', without('SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL\n     AND NOT', 'SELECT NOT'), ['D-10']],
    ['N-3 an edit of a revision writes what students see', inFn('fn_update_question_draft', EVER, 'false'), ['D-7']],
    ['N-4 making a revision writes what students see', inFn('fn_create_question_revision', EVER, 'false'), ['D-7', 'D-8']],
    ['N-5 publishing a revision does not bring its past paper', inFn('fn_publish_question_version', "IF v_meta ? 'sourceType' THEN", 'IF false THEN'), ['D-8']],
    ['N-6 the first publish writes too', inFn('fn_publish_question_version', 'IF NOT (NOT EXISTS', 'IF true OR NOT (NOT EXISTS'), ['D-9']],
    ['N-7 a draft edit does not write', inFn('fn_update_question_draft', "IF v_meta ? 'sourceType' AND", "IF false AND v_meta ? 'sourceType' AND"), ['D-5']],
    ['N-8 the import drops the date', inFn('fn_import_question_drafts', "NULLIF(v_pyq->>'tier', ''), v_paper_date)", "NULLIF(v_pyq->>'tier', ''), NULL)"), ['D-2', 'D-6', 'D-7', 'D-8']],
    ['N-9 the import takes a future date', inFn('fn_import_question_drafts', "IF v_paper_date > (now() AT TIME ZONE 'Asia/Kolkata')::date\n", 'IF false\n'), ['D-4']],
  ];
  for (const [name, variant, expected] of CONTROLS) {
    sql = variant;
    collect = [];
    for (const k of Object.keys(SCENARIOS)) await scenario(k, SCENARIOS[k]);
    const got = [...new Set(collect)];
    collect = null;
    sql = MIG;
    const missed = expected.filter((e) => !got.includes(e));
    const extra = got.filter((g) => !expected.includes(g));
    check(`${name} → caught by ${expected.join(', ')} and no other`, missed.length === 0 && extra.length === 0, `failing: ${got.join(', ') || 'none'}`);
  }

  const [left] = await q('select (select count(*)::int from public.question_versions) v, (select count(*)::int from public.question_sources) s');
  check('nothing is left behind (every scenario rolled back)', left.v === 0 && left.s === 0, JSON.stringify(left));
  await c.end();
  console.log(`IMPORTER-POLISH-B-LOCAL: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  crashed — ${e.message}`);
  process.exit(1);
});
