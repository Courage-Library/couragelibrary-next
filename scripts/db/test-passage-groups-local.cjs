#!/usr/bin/env node
/**
 * PASSAGE-GROUPS P1 — LOCAL-PG gate for migration 190 (owner "go", 26 Dec 2026).
 * Runs ONLY against the throwaway local PostgreSQL on 127.0.0.1 (scripts/db/local-pg.cjs, 186 applied, 190 NOT applied or rolled
 * back); the project database is never contacted. Every scenario applies 190 inside its own transaction and ROLLS IT BACK.
 * The actor is a made-up auth.users row inside that transaction (no e-mail, rolled back).
 * --live (PASSAGE-GROUPS-P1-LIVE, after 190 is applied; CI live job, shard dbtail): the SAME scenarios P-2 … P-9 against the
 * project database, each in one rolled-back transaction (safeBegin: lock and statement timeouts); 190 must already be
 * applied (nothing is applied here); the actor is the QA admin (no auth.users row is written); P-1 keeps only its read
 * checks (privileges, RLS, the servable body). P-10 (the rollback) and the negative controls N-* run on the local copy
 * only: they apply DDL, which would lock live tables.
 *   P-1  190 applies; a second apply is refused by its preflight; the Question Factory functions it does not replace keep their
 *        md5; the passage tables have RLS on, no policy, and anon / authenticated can neither read nor write them (SET ROLE);
 *        no new function is SECURITY DEFINER or callable by anon / authenticated; no existing row is written
 *   P-2  a set of 5 imports whole: 1 passage, version 1 DRAFT, 5 questions at positions 1–5, the past paper on every question
 *   P-3  all or none: a set with one bad question writes NOTHING; 1 and 11 questions, 99 and 6,001 characters, a picture,
 *        a bad key are refused
 *   P-4  duplicates: "Blank 1" of another passage imports; the same passage again is refused; the same question twice in one
 *        passage is refused; a normal question "Blank 1" with the same options imports
 *   P-5  a question of a set moves only with its set: the question transition, the draft edit, a direct insert with a link and
 *        a change of the link are refused
 *   P-6  review + publish together: approval needs "passage_checked"; the whole set is approved and published at once
 *   P-7  published = frozen: the passage text, a question's text and a delete are refused; a revision of one question alone too
 *   P-8  P1 serves nothing: a question of a published set is not servable; a normal published question still is
 *   P-9  edit: a draft set changes in place; a published set gets a NEW version of the whole set; publishing it supersedes the old
 *   P-10 the rollback refuses while sets exist; on a clean apply it restores the 174 servable body and leaves no 190 object
 *   N-*  negative controls: 190 without the link guard, without the servable condition, or with the passage left out of the
 *        question checksum must FAIL the named checks
 * Usage: node scripts/db/test-passage-groups-local.cjs [--port=54329]
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const LIVE = process.argv.includes('--live');
const NAME = LIVE ? 'PASSAGE-GROUPS-P1-LIVE' : 'PASSAGE-GROUPS-LOCAL';

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54329);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261226000190_passage_groups_p1.sql');
const ROLL = read('docs/database/rollback/190_rollback.sql');
const SERVABLE_174 = 'fd44ee47aa0981d9b678ab9cbc03babf';
/** the functions 190 calls or sits beside and must leave exactly as they are */
const UNTOUCHED = [
  'public.fn_import_question_drafts(jsonb,uuid)',
  'public.fn_update_question_draft(uuid,uuid,jsonb)',
  'public.fn_create_question_revision(uuid,uuid,jsonb)',
  'public.fn_transition_question_version(uuid,text,uuid,text,jsonb)',
  'public.fn_publish_question_version(uuid,uuid)',
  'public.fn_qf_enforce_question_version_integrity()',
  'public.fn_qf_assert_item_shape(jsonb,text)',
  'public.fn_question_stem_checksum(text)',
  'public.fn_qf_find_exact_duplicates(uuid,text[],uuid)',
  'public.fn_qf_version_key_problem(uuid)',
];
const NEW_FUNCTIONS = [
  'public.fn_qf_passage_link_guard()', 'public.fn_passage_versions_integrity()', 'public.fn_passages_integrity()',
  'public.fn_qf_passage_question_checksum(text,text)', 'public.fn_qf_passage_item_duplicate(uuid,text,jsonb,uuid)',
  'public.fn_qf_passage_set_whole(uuid)', 'public.fn_import_passage_set(jsonb,uuid)',
  'public.fn_transition_passage_set(uuid,text,uuid,text,jsonb)', 'public.fn_publish_passage_set(uuid,uuid)',
  'public.fn_save_passage_set(uuid,uuid,jsonb)',
];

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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

(async () => {
  const c = LIVE ? new Client({ ...require('./_db-env.cjs').dbTarget().pg, port: 6543 }) : new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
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
  const one = async (s, p) => {
    await c.query('SAVEPOINT y');
    try {
      const r = (await c.query(s, p)).rows[0];
      await c.query('RELEASE SAVEPOINT y');
      return { row: r, error: null };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT y');
      return { row: null, error: e.message };
    }
  };
  const md5 = async (sig) => (await q('select md5(pg_get_functiondef($1::regprocedure)) m', [sig]))[0].m;

  const applied = !!(await q(`select to_regclass('public.passages') r`).then((r) => r[0].r));
  if (LIVE && !applied) {
    console.log('BLOCKED: 190 is not applied; the live gate runs after the apply');
    process.exit(2);
  }
  if (!LIVE && applied) {
    console.log('BLOCKED: 190 is applied here; roll it back first (node scripts/db/local-pg.cjs rollback --file=…190…)');
    process.exit(2);
  }
  if (!LIVE && (await md5('public.fn_qf_version_is_servable(uuid)')) !== SERVABLE_174) {
    console.log('BLOCKED: fn_qf_version_is_servable is not the 174 definition');
    process.exit(2);
  }
  // live: never a real row (LIVE-REAL-ROW-WRITES) — the QA exam and the permanent QA bank topic (migration 166: importing under
  // it takes no taxonomy-scope lock, so it is safe next to the other shards); local: any topic and exam of the copy
  const [topic] = LIVE
    ? [{ id: await require('../live/_qa-mock.cjs').qaBankTopic(q) }]
    : await q(`select t.id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' order by t.id limit 1`);
  const [exam] = LIVE
    ? await q(`select id, slug from public.exams where slug = $1`, [require('../live/_qa-exam-guard.cjs').QA_EXAM])
    : await q(`select e.id, e.slug from public.exams e join public.exam_categories ec on ec.id = e.category_id where not ec.is_internal and not e.require_subtopic_on_publish order by e.slug limit 1`);
  if (LIVE && exam) await require('../live/_qa-exam-guard.cjs').assertQaExam(q, exam.id);
  if (!topic || !exam) {
    console.log('BLOCKED: no topic / exam in the local data');
    process.exit(2);
  }
  let actor = '00000000-0000-4000-8000-0000000000bb';
  if (LIVE) {
    const [admin] = await q(`select id from auth.users where email = 'qa-admin@courage-library.test'`);
    if (!admin) {
      console.log('BLOCKED: the QA admin is missing');
      process.exit(2);
    }
    actor = admin.id;
  }
  const CHECKLIST = { correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true, passage_checked: true };
  const KEYS = ['A', 'B', 'C', 'D'];
  const EXPL = 'The passage says so in its second sentence; the other options contradict it.';
  const text = (seed, n = 600) => {
    let s = `${seed}. `;
    while (s.length < n) s += `The village market of ${seed} opened before sunrise and the traders arranged their fruit in long rows. `;
    return s.slice(0, n).trim();
  };
  const qitem = (i, over = {}) => ({
    client_ref: `row-${i}`, target_topic_id: topic.id, stem: over.stem ?? `Blank ${i}`, difficulty: 'medium',
    options: (over.options ?? ['quickly', 'slowly', 'loudly', 'softly']).map((t, k) => (typeof t === 'string' ? { key: KEYS[k], text: t } : t)),
    correct_key: over.correct ?? 'A', explanation_md: over.explanation ?? EXPL, authoring_metadata: { sourceType: 'PYQ', pyq: { examSlug: exam.slug, year: 2025 } },
    ...(over.extra ?? {}),
  });
  const setOf = (key, passage, n = 5, over = {}) => ({
    origin: 'CSV_IMPORT', contract_version: 'v', exam_id: exam.id, submitted_count: n,
    passage: { key, kind: 'cloze', title: null, text: passage, language: 'en', pyq: over.pyq === undefined ? { exam_id: exam.id, year: 2025, shift: '3', exam_date: '2025-10-07', tier: null } : over.pyq },
    items: over.items ?? Array.from({ length: n }, (_, i) => qitem(i + 1, over.item?.(i + 1) ?? {})),
  });
  const importSet = (s) => one('select public.fn_import_passage_set($1::jsonb, $2::uuid) r', [JSON.stringify(s), actor]);
  const counts = async () => (await q(`select (select count(*) from public.questions)::int q, (select count(*) from public.question_versions)::int v, (select count(*) from public.question_options)::int o, (select count(*) from public.question_answers)::int a, (select count(*) from public.question_sources)::int s, (select count(*) from public.question_import_batches)::int b`))[0];
  // P1-LIVE-OWN-ROWS (owner 27 Dec 2026): whole-table counts, so callers compare BEFORE vs AFTER inside their own
  // transaction (the change their step made). Never an absolute number: the live tables hold real sets (24 on 27 Dec).
  const passageCounts = async () => (await q(`select (select count(*) from public.passages)::int p, (select count(*) from public.passage_versions)::int pv`))[0];
  const members = (pv) => q(`select v.id, v.question_id, v.passage_position, v.lifecycle_status, v.is_current, q.status from public.question_versions v join public.questions q on q.id = v.question_id where v.passage_version_id = $1 order by v.passage_position`, [pv]);
  const pvRow = async (pv) => (await q(`select pv.*, p.status passage_status from public.passage_versions pv join public.passages p on p.id = pv.passage_id where pv.id = $1`, [pv]))[0];
  const move = (pv, to, notes = null, list = null) => err('select public.fn_transition_passage_set($1::uuid,$2,$3::uuid,$4,$5::jsonb)', [pv, to, actor, notes, list ? JSON.stringify(list) : null]);
  const publish = (pv) => err('select public.fn_publish_passage_set($1::uuid,$2::uuid)', [pv, actor]);
  const toPublished = async (pv) => {
    for (const e of [await move(pv, 'IN_REVIEW'), await move(pv, 'APPROVED', null, CHECKLIST), await publish(pv)]) if (e) throw new Error(e);
  };
  const imported = async (s) => {
    const r = await importSet(s);
    if (r.error) throw new Error(r.error);
    return r.row.r;
  };
  const normal = (stem, options, correct = 'A') => one('select public.fn_import_question_drafts($1::jsonb, $2::uuid) r', [JSON.stringify({
    origin: 'CSV_IMPORT', contract_version: 'v', target_topic_id: topic.id, target_exam_id: exam.id,
    items: [{ client_ref: 'n1', stem, difficulty: 'medium', language: 'en', options: options.map((t, k) => ({ key: KEYS[k], text: t })), correct_key: correct, explanation_md: EXPL, source_type: 'ORIGINAL', authoring_metadata: {} }],
  }), actor]);
  const OPT = ['quickly', 'slowly', 'loudly', 'softly'];

  let sql = MIG;
  const scenario = async (name, fn) => {
    await safeBegin(c);
    try {
      if (!LIVE) {
        await c.query(`insert into auth.users (id, aud, role) values ($1, 'authenticated', 'authenticated')`, [actor]);
        await c.query(sql);
      }
      await fn();
    } catch (e) {
      check(name, false, e.message);
    } finally {
      await c.query('ROLLBACK');
    }
  };

  const SCENARIOS = {
    'P-2': async () => {
      const r = await imported(setOf('RC-12', text('Alpha')));
      const m = await members(r.passage_version_id);
      const pv = await pvRow(r.passage_version_id);
      const src = (await q(`select count(*)::int n from public.question_sources s join public.question_versions v on v.question_id = s.question_id where v.passage_version_id = $1 and s.source_type = 'PYQ' and s.year = 2025 and s.shift = 3 and s.exam_date = '2025-10-07'`, [r.passage_version_id]))[0].n;
      check('P-2 a set of 5 imports whole: passage v1 DRAFT (5 questions), positions 1–5 all DRAFT, the past paper on all 5',
        pv.version_number === 1 && pv.lifecycle_status === 'DRAFT' && pv.question_count === 5 && pv.source_key === 'RC-12' && m.length === 5 && m.map((x) => x.passage_position).join() === '1,2,3,4,5' && m.every((x) => x.lifecycle_status === 'DRAFT' && x.status === 'draft') && src === 5,
        JSON.stringify({ pv: pv && pv.lifecycle_status, m, src }));
    },
    'P-3': async () => {
      const before = await counts();
      const pcBefore = await passageCounts();
      const bad = await importSet(setOf('CLOZE-07', text('Beta'), 5, { item: (i) => (i === 4 ? { correct: 'E' } : {}) }));
      const after = await counts();
      const pc = await passageCounts();
      check('P-3 all or none: question 4 without a valid answer → the set is refused and NOTHING is written', /QF_ITEM_INVALID: question 4 of set CLOZE-07/.test(bad.error || '') && JSON.stringify(before) === JSON.stringify(after) && pc.p === pcBefore.p && pc.pv === pcBefore.pv, JSON.stringify({ bad: bad.error, before, after, pc, pcBefore }));
      const tooFew = await importSet(setOf('S1', text('Gamma'), 1));
      const tooMany = await importSet(setOf('S11', text('Delta'), 11));
      const short = await importSet(setOf('SHORT', 'x'.repeat(99)));
      const long = await importSet(setOf('LONG', 'y'.repeat(6001)));
      const pic = await importSet(setOf('PIC', text('Epsilon'), 3, { item: (i) => (i === 2 ? { extra: { question_image_url: `https://ref.supabase.co/storage/v1/object/public/question-images/questions/${'a'.repeat(64)}.webp` } } : {}) }));
      const key = await importSet(setOf('bad key!', text('Zeta')));
      check('P-3 limits: 1 and 11 questions, 99 and 6,001 characters, a picture and a bad key are refused',
        /QF_PASSAGE_SET_SIZE/.test(tooFew.error || '') && /QF_PASSAGE_SET_SIZE/.test(tooMany.error || '') && /QF_PASSAGE_LENGTH/.test(short.error || '') && /QF_PASSAGE_LENGTH/.test(long.error || '') && /has a picture/.test(pic.error || '') && /QF_BATCH_INVALID/.test(key.error || ''),
        JSON.stringify({ tooFew: tooFew.error, tooMany: tooMany.error, short: short.error, long: long.error, pic: pic.error, key: key.error }));
      const fits = await importSet(setOf('EDGE', 'z'.repeat(100), 2));
      const fits2 = await importSet(setOf('EDGE2', 'w'.repeat(6000), 10));
      check('P-3 the edges fit: 100 characters with 2 questions, 6,000 characters with 10 questions', !fits.error && !fits2.error, JSON.stringify({ fits: fits.error, fits2: fits2.error }));
    },
    'P-4': async () => {
      await imported(setOf('A1', text('Eta'), 2));
      const other = await importSet(setOf('B1', text('Theta'), 2));
      const samePassage = await importSet(setOf('A2', text('Eta'), 2, { item: (i) => ({ stem: `Question ${i} about the market` }) }));
      const twice = await importSet(setOf('C1', text('Iota'), 2, { item: () => ({ stem: 'Blank 1' }) }));
      const plain = await normal('Blank 1', OPT);
      check('P-4 "Blank 1" of ANOTHER passage imports (not a duplicate)', !other.error, other.error);
      check('P-4 the same passage again is refused (QF_PASSAGE_DUPLICATE); the same question twice in one passage is refused (QF_DUPLICATE)', /QF_PASSAGE_DUPLICATE/.test(samePassage.error || '') && /QF_DUPLICATE/.test(twice.error || ''), JSON.stringify({ samePassage: samePassage.error, twice: twice.error }));
      check('P-4 a normal question "Blank 1" with the same options imports (a set question is no duplicate of it)', !plain.error, plain.error);
      const conflict = await importSet(setOf('C2', text('Kappa'), 2, { items: [qitem(1, { stem: 'Blank 1' }), qitem(2, { stem: 'Blank 1', options: ['slowly', 'quickly', 'softly', 'loudly'], correct: 'A' })] }));
      check('P-4 the same question and options in one passage with another right answer is QF_CONFLICTING_ANSWER', /QF_CONFLICTING_ANSWER/.test(conflict.error || ''), conflict.error);
    },
    'P-5': async () => {
      const r = await imported(setOf('G1', text('Lambda'), 3));
      const [m1] = await members(r.passage_version_id);
      const single = await err('select public.fn_transition_question_version($1::uuid, $2, $3::uuid)', [m1.id, 'IN_REVIEW', actor]);
      const edit = await err('select public.fn_update_question_draft($1::uuid,$2::uuid,$3::jsonb)', [m1.id, actor, JSON.stringify({ stem: 'Changed', options: OPT.map((t, k) => ({ key: KEYS[k], text: t })), correct_key: 'A', explanation_md: EXPL })]);
      const link = await err('update public.question_versions set passage_position = 3 where id = $1', [m1.id]);
      const insert = await err(`insert into public.question_versions (question_id, version_number, question_text, difficulty, language, options_type, is_current, lifecycle_status, content_checksum, passage_version_id, passage_position) values ($1, 9, 'x', 'medium', 'en', 'text', false, 'DRAFT', 'x', $2, 9)`, [m1.question_id, r.passage_version_id]);
      const passageDirect = await err(`update public.passage_versions set lifecycle_status = 'IN_REVIEW' where id = $1`, [r.passage_version_id]);
      check('P-5 a question of a set moves only with its set: transition, draft edit, a link change, a linked insert and a direct passage stage change are refused',
        /QF_PASSAGE_SET_ONLY/.test(single || '') && /QF_PASSAGE_SET_ONLY/.test(edit || '') && /QF_PASSAGE_SET_ONLY/.test(link || '') && /QF_PASSAGE_SET_ONLY/.test(insert || '') && /QF_LIFECYCLE_VIOLATION/.test(passageDirect || ''),
        JSON.stringify({ single, edit, link, insert, passageDirect }));
    },
    'P-6': async () => {
      const r = await imported(setOf('R1', text('Mu'), 4));
      const pv = r.passage_version_id;
      const review = await move(pv, 'IN_REVIEW');
      const noPassage = await move(pv, 'APPROVED', null, { ...CHECKLIST, passage_checked: false });
      const early = await publish(pv);
      const approve = await move(pv, 'APPROVED', null, CHECKLIST);
      const m1 = await members(pv);
      const pub = await publish(pv);
      const m2 = await members(pv);
      const row = await pvRow(pv);
      check('P-6 approval needs passage_checked; publishing before approval is refused', !review && /passage_checked/.test(noPassage || '') && /only an APPROVED set/.test(early || ''), JSON.stringify({ review, noPassage, early }));
      check('P-6 the whole set is approved together and published together (passage + 4 questions current, statuses published)',
        !approve && !pub && m1.every((x) => x.lifecycle_status === 'APPROVED') && m2.every((x) => x.lifecycle_status === 'PUBLISHED' && x.is_current && x.status === 'published') && row.lifecycle_status === 'PUBLISHED' && row.is_current && row.passage_status === 'published',
        JSON.stringify({ approve, pub, m2, row: row && [row.lifecycle_status, row.is_current, row.passage_status] }));
      const r2 = await imported(setOf('R2', text('Nu'), 2));
      await move(r2.passage_version_id, 'IN_REVIEW');
      const reject = await move(r2.passage_version_id, 'REJECTED');
      const rejectNotes = await move(r2.passage_version_id, 'REJECTED', 'The passage is not ours.');
      const m3 = await members(r2.passage_version_id);
      check('P-6 rejecting needs notes and rejects every question of the set', /QF_NOTES_REQUIRED/.test(reject || '') && !rejectNotes && m3.every((x) => x.lifecycle_status === 'REJECTED'), JSON.stringify({ reject, rejectNotes, m3 }));
    },
    'P-7': async () => {
      const r = await imported(setOf('F1', text('Xi'), 2));
      await toPublished(r.passage_version_id);
      const [m1] = await members(r.passage_version_id);
      const ptext = await err(`update public.passage_versions set passage_text = $2 where id = $1`, [r.passage_version_id, text('Changed')]);
      const qtext = await err(`update public.question_versions set question_text = 'changed' where id = $1`, [m1.id]);
      const del = await err(`delete from public.passage_versions where id = $1`, [r.passage_version_id]);
      const revision = await err('select public.fn_create_question_revision($1::uuid,$2::uuid,$3::jsonb)', [m1.question_id, actor, JSON.stringify({ stem: 'Changed blank', options: OPT.map((t, k) => ({ key: KEYS[k], text: t })), correct_key: 'A', explanation_md: EXPL })]);
      check('P-7 published = frozen: the passage text, a question text and a delete are refused; a revision of one question alone is refused',
        /QF_IMMUTABLE_VERSION/.test(ptext || '') && !!qtext && /QF_IMMUTABLE_VERSION/.test(del || '') && /QF_PASSAGE_SET_ONLY/.test(revision || ''),
        JSON.stringify({ ptext, qtext, del, revision }));
    },
    'P-8': async () => {
      const r = await imported(setOf('S1', text('Omicron'), 2));
      await toPublished(r.passage_version_id);
      const [m1] = await members(r.passage_version_id);
      const n = await normal('A normal question that is published', OPT);
      if (n.error) throw new Error(n.error);
      const nv = n.row.r.items[0].version_id;
      for (const [to, list] of [['IN_REVIEW', null], ['APPROVED', CHECKLIST]]) {
        const e = await err('select public.fn_transition_question_version($1::uuid,$2,$3::uuid,null,$4::jsonb)', [nv, to, actor, list ? JSON.stringify(list) : null]);
        if (e) throw new Error(e);
      }
      const e = await err('select public.fn_publish_question_version($1::uuid,$2::uuid)', [nv, actor]);
      if (e) throw new Error(e);
      const s = (await q('select public.fn_qf_version_is_servable($1) a, public.fn_qf_version_is_servable($2) b', [m1.id, nv]))[0];
      check('P-8 P1 serves nothing: a question of a published set is NOT servable; a normal published question still is', s.a === false && s.b === true, JSON.stringify(s));
    },
    'P-9': async () => {
      const pcBefore = await passageCounts();
      const r = await imported(setOf('E1', text('Pi'), 2));
      const pv = r.passage_version_id;
      const payload = (seed, stems) => JSON.stringify({ title: 'Edited', text: text(seed), items: stems.map((stem, k) => ({ position: k + 1, stem, difficulty: 'easy', options: OPT.map((t, i) => ({ key: KEYS[i], text: t })), correct_key: 'B', explanation_md: EXPL })) });
      const inPlace = await one('select public.fn_save_passage_set($1::uuid,$2::uuid,$3::jsonb) r', [pv, actor, payload('Rho', ['Edited blank 1', 'Edited blank 2'])]);
      const after = await pvRow(pv);
      const m = await members(pv);
      check('P-9 a draft set is edited in place (same versions, new passage text)', !inPlace.error && inPlace.row.r.mode === 'draft' && after.title === 'Edited' && after.passage_text.startsWith('Rho') && m.length === 2 && (await passageCounts()).pv === pcBefore.pv + 1, JSON.stringify({ e: inPlace.error, pcBefore }));
      await toPublished(pv);
      const rev = await one('select public.fn_save_passage_set($1::uuid,$2::uuid,$3::jsonb) r', [pv, actor, payload('Sigma', ['Revised blank 1', 'Revised blank 2'])]);
      const second = await one('select public.fn_save_passage_set($1::uuid,$2::uuid,$3::jsonb) r', [pv, actor, payload('Tau', ['Again 1', 'Again 2'])]);
      if (rev.error) throw new Error(rev.error);
      const pv2 = rev.row.r.passage_version_id;
      const m2 = await members(pv2);
      const v2 = await pvRow(pv2);
      const oldStill = await pvRow(pv);
      check('P-9 a published set gets a NEW version of the whole set (passage v2 DRAFT + 2 new question versions); the old one stays current; a second open version is refused',
        rev.row.r.mode === 'revision' && pv2 !== pv && v2.version_number === 2 && v2.lifecycle_status === 'DRAFT' && m2.length === 2 && m2.every((x) => x.lifecycle_status === 'DRAFT') && oldStill.is_current && /QF_REVISION_EXISTS/.test(second.error || ''),
        JSON.stringify({ v2: v2 && [v2.version_number, v2.lifecycle_status], m2, second: second.error }));
      await toPublished(pv2);
      const oldNow = await pvRow(pv);
      const oldMembers = await members(pv);
      const newMembers = await members(pv2);
      check('P-9 publishing the new version supersedes the old set: passage v1 and its questions SUPERSEDED, v2 current',
        oldNow.lifecycle_status === 'SUPERSEDED' && !oldNow.is_current && oldMembers.every((x) => x.lifecycle_status === 'SUPERSEDED' && !x.is_current) && newMembers.every((x) => x.lifecycle_status === 'PUBLISHED' && x.is_current),
        JSON.stringify({ old: [oldNow.lifecycle_status, oldNow.is_current], oldMembers, newMembers }));
    },
    'P-10': async () => {
      await imported(setOf('Z1', text('Upsilon'), 2));
      const refused = await err(ROLL);
      check('P-10 the rollback refuses while a passage set exists', /passage sets exist/.test(refused || ''), refused);
    },
  };

  // P-1: the migration itself (live: its read checks only)
  await safeBegin(c);
  try {
    if (LIVE) throw Object.assign(new Error('live'), { live: true });
    const before = {};
    for (const s of UNTOUCHED) before[s] = await md5(s);
    const rowsBefore = await counts();
    await c.query(`insert into auth.users (id, aud, role) values ($1, 'authenticated', 'authenticated')`, [actor]);
    await c.query(MIG);
    const again = await err(MIG);
    const changed = [];
    for (const s of UNTOUCHED) if ((await md5(s)) !== before[s]) changed.push(s);
    check('P-1 190 applies; a second apply is refused by the preflight; the Question Factory functions it does not replace keep their md5', /PASSAGE_GROUPS_190_PREFLIGHT/.test(again || '') && changed.length === 0, JSON.stringify({ again, changed }));
    const sec = await q(`select p.oid::regprocedure::text sig, p.prosecdef, has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth, has_function_privilege('service_role', p.oid, 'EXECUTE') svc from pg_proc p where p.oid = any($1::regprocedure[])`, [NEW_FUNCTIONS]);
    check('P-1 no new SECURITY DEFINER; no new function callable by anon / authenticated; service_role can call them', sec.length === NEW_FUNCTIONS.length && sec.every((r) => !r.prosecdef && !r.anon && !r.auth && r.svc), JSON.stringify(sec));
    const tables = await q(`select c.relname, c.relrowsecurity, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) policies from pg_class c where c.oid in ('public.passages'::regclass, 'public.passage_versions'::regclass)`);
    const asRole = async (role, s) => {
      await c.query('SAVEPOINT r');
      try {
        await c.query(`SET LOCAL ROLE ${role}`);
        await c.query(s);
        return null;
      } catch (e) {
        return e.message;
      } finally {
        await c.query('ROLLBACK TO SAVEPOINT r');
      }
    };
    const denied = [];
    for (const role of ['anon', 'authenticated']) {
      for (const s of ['select 1 from public.passages limit 1', 'select 1 from public.passage_versions limit 1', `insert into public.passages (exam_id, kind) values ('${exam.id}', 'reading')`, `select public.fn_import_passage_set('{}'::jsonb, '${actor}'::uuid)`]) {
        denied.push(/permission denied/.test((await asRole(role, s)) || ''));
      }
    }
    check('P-1 the passage tables: RLS on, no policy; anon and authenticated are refused reading, writing and calling the import', tables.length === 2 && tables.every((t) => t.relrowsecurity && t.policies === 0) && denied.every(Boolean), JSON.stringify({ tables, denied }));
    const rowsAfter = await counts();
    check('P-1 no existing row is written (questions, versions, options, answers, sources, batches unchanged); no version is linked', JSON.stringify(rowsBefore) === JSON.stringify(rowsAfter) && (await q('select count(*)::int n from public.question_versions where passage_version_id is not null'))[0].n === 0, JSON.stringify({ rowsBefore, rowsAfter }));
    const servable = await q(`select pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure) d, (select prosecdef from pg_proc where oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure) s`);
    check('P-1 the servable check is the 174 body + the passage condition, still SECURITY INVOKER', /q\.time_sensitive OR v\.passage_version_id IS NOT NULL/.test(servable[0].d) && !servable[0].s, servable[0].d);
  } catch (e) {
    if (!e.live) check('P-1', false, e.message);
  } finally {
    await c.query('ROLLBACK');
  }
  if (LIVE) {
    await safeBegin(c, { readOnly: true });
    try {
      const sec = await q(`select p.oid::regprocedure::text sig, p.prosecdef, has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth, has_function_privilege('service_role', p.oid, 'EXECUTE') svc from pg_proc p where p.oid = any($1::regprocedure[])`, [NEW_FUNCTIONS]);
      check('P-1 no SECURITY DEFINER; no set function callable by anon / authenticated; service_role can call them', sec.length === NEW_FUNCTIONS.length && sec.every((r) => !r.prosecdef && !r.anon && !r.auth && r.svc), JSON.stringify(sec));
      const tables = await q(`select c.relname, c.relrowsecurity, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) policies, has_table_privilege('anon', c.oid, 'SELECT') anon_read, has_table_privilege('authenticated', c.oid, 'SELECT') auth_read, has_table_privilege('authenticated', c.oid, 'INSERT') auth_write from pg_class c where c.oid in ('public.passages'::regclass, 'public.passage_versions'::regclass)`);
      check('P-1 the passage tables: RLS on, no policy, no read or write for anon / authenticated', tables.length === 2 && tables.every((t) => t.relrowsecurity && t.policies === 0 && !t.anon_read && !t.auth_read && !t.auth_write), JSON.stringify(tables));
      const servable = await q(`select pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure) d, (select prosecdef from pg_proc where oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure) s`);
      check('P-1 the servable check leaves passage members and undated / stale time-sensitive questions out (196 body), still SECURITY INVOKER', /v\.passage_version_id IS NOT NULL\s+OR \(q\.time_sensitive AND \(q\.stale_after IS NULL OR q\.stale_after <= /.test(servable[0].d) && !servable[0].s, 'servable body');
    } catch (e) {
      check('P-1', false, e.message);
    } finally {
      await c.query('ROLLBACK');
    }
  }

  for (const [name, fn] of Object.entries(SCENARIOS)) if (!(LIVE && name === 'P-10')) await scenario(name, fn);
  if (LIVE) {
    await c.end();
    console.log(`\n${NAME}: ${passed} passed, ${failed} failed (P-10 and N-1 … N-3 run on the local copy: scripts/db/test-passage-groups-local.cjs)`);
    process.exit(failed === 0 ? 0 : 1);
  }

  // P-10b: a clean apply → the rollback restores 174 and removes every 190 object
  await safeBegin(c);
  try {
    await c.query(MIG);
    const e = await err(ROLL);
    const left = (await q(`select (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like '%passage%') f, to_regclass('public.passages') t, (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'question_versions' and column_name like 'passage%') col`))[0];
    check('P-10 on a clean apply the rollback restores the 174 servable body and leaves no 190 object', !e && (await md5('public.fn_qf_version_is_servable(uuid)')) === SERVABLE_174 && left.f === 0 && !left.t && left.col === 0, JSON.stringify({ e, left }));
  } catch (e) {
    check('P-10', false, e.message);
  } finally {
    await c.query('ROLLBACK');
  }

  // N-*: negative controls — a weakened 190 must fail the named checks
  const controls = [
    ['N-1 without the link guard', (s) => s.replace(/CREATE TRIGGER trg_qf_passage_link_guard[\s\S]*?FOR EACH ROW EXECUTE FUNCTION public\.fn_qf_passage_link_guard\(\);/, ''), 'P-5'],
    ['N-2 without the servable condition', (s) => s.replace('(q.time_sensitive OR v.passage_version_id IS NOT NULL)', 'q.time_sensitive').replace("position('v.passage_version_id IS NOT NULL' IN pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) = 0", 'false'), 'P-8'],
    ["N-3 the passage left out of a question's checksum", (s) => s.replace("public.fn_question_stem_checksum(COALESCE(p_stem, '') || E'\\nqfpassage\\n' || COALESCE(p_passage, ''))", "public.fn_question_stem_checksum(COALESCE(p_stem, ''))"), 'P-4'],
  ];
  for (const [name, mutate, want] of controls) {
    const variant = mutate(MIG);
    if (variant === MIG) {
      check(`${name}: the mutation applies`, false, 'the mutation did not change the migration');
      continue;
    }
    sql = variant;
    collect = [];
    await scenario(want, SCENARIOS[want]);
    const hits = collect;
    collect = null;
    sql = MIG;
    check(`${name} fails ${want}`, hits.includes(want), JSON.stringify(hits));
  }

  await c.end();
  console.log(`\n${NAME}: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(`${NAME} crashed:`, e.message);
  process.exit(1);
});
