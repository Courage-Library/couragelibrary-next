#!/usr/bin/env node
/**
 * IMPORTER-FIXPACK — LOCAL-PG gate for migration 175 (when two questions are the same question; owner rule, 17 Dec 2026).
 * Runs ONLY against the throwaway local PostgreSQL on 127.0.0.1 (scripts/db/local-pg.cjs, 174 applied, 175 NOT applied or rolled
 * back); the project database is never contacted. Every scenario applies 175 inside its own transaction and ROLLS IT BACK.
 *   E-1  175 applies on the 174 definitions; a second apply is refused by the preflight; the freeze check, the checksum and the
 *        item shape check (Gate 1, incl. the 40-character explanation) keep their md5; the three functions keep their security
 *   E-2  "Choose the synonym of ABATE." and "Choose the antonym of ABATE." with the same 4 options BOTH import
 *   E-3  "Find the odd one out." twice with other options: both import (174 refused the second — the bug)
 *   E-4  picture options: the same wording with other pictures imports; the same pictures in another order with the same right
 *        picture is refused (QF_DUPLICATE); the same pictures with another right picture is QF_CONFLICTING_ANSWER
 *   E-5  exact: the same question with its options shuffled and the same right OPTION (another letter) is refused, QF_DUPLICATE,
 *        with the 174 message; the same question with another right option is QF_CONFLICTING_ANSWER
 *   E-6  edit a draft: into an exact copy → QF_DUPLICATE; into the same options with another answer → QF_CONFLICTING_ANSWER;
 *        into other options → saved; an edit of a question to its own options still saves
 *   E-7  a revision: the same three cases
 *   E-8  Gate 1 is unchanged: a 39-character explanation and 3 options are still refused (QF_ITEM_INVALID)
 *   E-9  no row is written by the migration: questions, question_versions, question_options, question_sources counts unchanged
 *   E-10 the rollback restores the three 174 definitions (md5) and the 174 rule (the odd-one-out pair is refused again)
 *   N-*  negative controls: 175 with the option-set clause or the answer test taken out must FAIL the named checks
 * Usage: node scripts/db/test-importer-fixpack-local.cjs [--port=54329]
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54329);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261218000175_duplicate_option_set.sql');
const ROLL = read('docs/database/rollback/175_rollback.sql');
const MD5_174 = {
  'public.fn_import_question_drafts(jsonb,uuid)': '2b4c91c3c30dce6962c7257ac93243ce',
  'public.fn_update_question_draft(uuid,uuid,jsonb)': '25a75cdf2c89379aa7c5b7c7219eee90',
  'public.fn_create_question_revision(uuid,uuid,jsonb)': '761398d95516dfebe63f6832853d10f7',
};
const UNTOUCHED = {
  'public.fn_qf_enforce_question_version_integrity()': 'd0ed49f682fd6ee8d91502be28f3ae45',
  'public.fn_question_stem_checksum(text)': '6ea0f51e152340118defe6c5e75d4c91',
  'public.fn_qf_assert_item_shape(jsonb,text)': '55aacf1b9ad33531fa55d3396caceaa6',
};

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
  const md5 = async (sig) => (await q('select md5(pg_get_functiondef($1::regprocedure)) m', [sig]))[0].m;
  // the starting point must be 174 exactly (175 not applied, or rolled back)
  for (const [sig, m] of Object.entries(MD5_174)) {
    if ((await md5(sig)) !== m) {
      console.log(`BLOCKED: ${sig} is not the 174 definition (is 175 applied here?)`);
      process.exit(2);
    }
  }
  let sql = MIG;
  const scenario = async (name, fn, { with175 = true } = {}) => {
    await safeBegin(c);
    try {
      if (with175) await c.query(sql);
      await fn();
    } catch (e) {
      check(name, false, e.message);
    } finally {
      await c.query('ROLLBACK');
    }
  };
  const [topic] = await q(`select t.id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' order by t.id limit 1`);
  const [exam] = await q(`select e.id from public.exams e join public.exam_categories ec on ec.id = e.category_id where not ec.is_internal and not e.require_subtopic_on_publish order by e.slug limit 1`);
  if (!topic || !exam) {
    console.log('BLOCKED: no topic / exam in the local data');
    process.exit(2);
  }
  const actor = '00000000-0000-4000-8000-0000000000aa';
  const url = (ch) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${ch.repeat(64)}.webp`;
  // replica mode switches triggers and foreign keys off for these writes (the actor is not a real user locally)
  const call = async (s, p) => {
    await c.query('SET LOCAL session_replication_role = replica');
    const e = await err(s, p);
    await c.query('SET LOCAL session_replication_role = origin');
    return e;
  };
  const KEYS = ['A', 'B', 'C', 'D'];
  const ABATE = ['lessen', 'increase', 'praise', 'hide'];
  const item = ({ stem = 'Choose the synonym of ABATE.', options = ABATE, correct = 'A', explanation = 'Abate means to become less intense; the right option names that meaning.' } = {}) => ({
    client_ref: 'r1', stem, difficulty: 'medium', language: 'en',
    options: options.map((o, i) => (typeof o === 'string' ? { key: KEYS[i], text: o } : { key: KEYS[i], text: '', option_image_url: url(o.img) })),
    correct_key: correct, explanation_md: explanation, source_type: 'ORIGINAL', authoring_metadata: {},
  });
  const imp = (it) => call('select public.fn_import_question_drafts($1::jsonb, $2::uuid)', [JSON.stringify({ origin: 'CSV_IMPORT', contract_version: 'v', target_topic_id: topic.id, target_exam_id: exam.id, items: [it] }), actor]);
  const edit = (id, it) => call('select public.fn_update_question_draft($1::uuid,$2::uuid,$3::jsonb)', [id, actor, JSON.stringify(it)]);
  const revise = (qid, it) => call('select public.fn_create_question_revision($1::uuid,$2::uuid,$3::jsonb)', [qid, actor, JSON.stringify(it)]);
  const versions = () => q('select id, question_id from public.question_versions order by created_at, version_number');
  /** the version that has this option text (created_at ties inside one transaction, so never pick by order) */
  const withOption = async (text) => (await q('select v.id, v.question_id from public.question_versions v join public.question_options o on o.question_version_id = v.id where o.option_text = $1', [text]))[0];
  const must = (e) => {
    if (e) throw new Error(e);
  };
  const DUP = /QF_DUPLICATE/;
  const CONFLICT = /QF_CONFLICTING_ANSWER/;
  const ODD = 'Find the odd one out.';
  const counts = async () => (await q(`select (select count(*) from public.questions) q, (select count(*) from public.question_versions) v, (select count(*) from public.question_options) o, (select count(*) from public.question_sources) s`))[0];

  const SCENARIOS = {
    'E-2': async () => {
      must(await imp(item()));
      const second = await imp(item({ stem: 'Choose the antonym of ABATE.', correct: 'B', explanation: 'Abate means to lessen, so its opposite is to increase; option B names it.' }));
      check('E-2 the synonym / antonym of ABATE pair with the same 4 options both import', !second && (await versions()).length === 2, second || '');
    },
    'E-3': async () => {
      must(await imp(item({ stem: ODD, options: ['apple', 'mango', 'carrot', 'banana'], correct: 'C' })));
      const second = await imp(item({ stem: ODD, options: ['red', 'blue', 'green', 'chair'], correct: 'D' }));
      check('E-3 two "Find the odd one out." questions with other options both import', !second && (await versions()).length === 2, second || '');
    },
    'E-4': async () => {
      const pics = [{ img: 'a' }, { img: 'b' }, { img: 'c' }, { img: 'd' }];
      const stem = 'Which figure completes the pattern?';
      must(await imp(item({ stem, options: pics, correct: 'A' })));
      const other = await imp(item({ stem, options: [{ img: 'e' }, { img: 'f' }, { img: 'a' }, { img: 'b' }], correct: 'A' }));
      const shuffled = await imp(item({ stem, options: [pics[1], pics[0], pics[3], pics[2]], correct: 'B' }));
      const otherRight = await imp(item({ stem, options: [pics[1], pics[0], pics[3], pics[2]], correct: 'A' }));
      check('E-4 picture options: other pictures import; the same pictures shuffled with the same right picture are refused; another right picture is a conflict', !other && DUP.test(shuffled || '') && CONFLICT.test(otherRight || ''), JSON.stringify({ other, shuffled, otherRight }));
    },
    'E-5': async () => {
      must(await imp(item()));
      const shuffled = await imp(item({ options: ['hide', 'lessen', 'praise', 'increase'], correct: 'B' }));
      const otherRight = await imp(item({ options: ['hide', 'lessen', 'praise', 'increase'], correct: 'D' }));
      const spaced = await imp(item({ stem: '  choose the SYNONYM of abate ', options: ['Lessen', 'increase.', 'praise', 'hide'] }));
      check('E-5 an exact copy (options shuffled, the same right option) is QF_DUPLICATE with the 174 message; another right option is QF_CONFLICTING_ANSWER; the checksum normalisation applies to options too', /QF_DUPLICATE: item 1 \(r1\) duplicates existing question version [0-9a-f]{8} \(already in exam: /.test(shuffled || '') && CONFLICT.test(otherRight || '') && DUP.test(spaced || ''), JSON.stringify({ shuffled, otherRight, spaced }));
    },
    'E-6': async () => {
      must(await imp(item()));
      must(await imp(item({ options: ['shrink', 'grow', 'fall', 'rise'] })));
      const draft = await withOption('shrink');
      const exact = await edit(draft.id, item());
      const conflict = await edit(draft.id, item({ correct: 'B' }));
      const other = await edit(draft.id, item({ options: ['reduce', 'expand', 'admire', 'conceal'] }));
      const self = await edit(draft.id, item({ options: ['reduce', 'expand', 'admire', 'conceal'], explanation: 'Abate means to reduce in amount or force; option A says it in one word.' }));
      check('E-6 edit: an exact copy is QF_DUPLICATE, the same options with another answer QF_CONFLICTING_ANSWER, other options save, an edit of its own options saves', DUP.test(exact || '') && CONFLICT.test(conflict || '') && !other && !self, JSON.stringify({ exact, conflict, other, self }));
    },
    'E-7': async () => {
      must(await imp(item()));
      must(await imp(item({ options: ['shrink', 'grow', 'fall', 'rise'] })));
      const second = await withOption('shrink');
      // a revision is made of a PUBLISHED question
      await c.query('SET LOCAL session_replication_role = replica');
      await c.query(`update public.question_versions set lifecycle_status = 'PUBLISHED' where id = $1`, [second.id]);
      await c.query('SET LOCAL session_replication_role = origin');
      const exact = await revise(second.question_id, item());
      const conflict = await revise(second.question_id, item({ correct: 'C' }));
      const other = await revise(second.question_id, item({ options: ['reduce', 'expand', 'admire', 'conceal'] }));
      check('E-7 revision: an exact copy is QF_DUPLICATE, another answer QF_CONFLICTING_ANSWER, other options are a new revision', DUP.test(exact || '') && CONFLICT.test(conflict || '') && !other, JSON.stringify({ exact, conflict, other }));
    },
    'E-8': async () => {
      const short = await imp(item({ explanation: 'x'.repeat(39) }));
      const three = await imp({ ...item(), options: item().options.slice(0, 3) });
      const forty = await imp(item({ stem: 'A new question about ABATE?', explanation: 'x'.repeat(40) }));
      check('E-8 Gate 1 unchanged: a 39-character explanation and 3 options are refused; 40 characters import', /QF_ITEM_INVALID: .*explanation must be at least 40 characters/.test(short || '') && /QF_ITEM_INVALID: .*exactly 4 options/.test(three || '') && !forty, JSON.stringify({ short, three, forty }));
    },
  };

  // E-1: the migration itself
  await scenario('E-1', async () => {
    const before = {};
    for (const s of Object.keys(UNTOUCHED)) before[s] = await md5(s);
    const again = await err(sql);
    const sec = await q(`select p.oid::regprocedure::text sig, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth from pg_proc p where p.oid = any($1::regprocedure[])`, [Object.keys(MD5_174)]);
    const changed = [];
    for (const s of Object.keys(MD5_174)) if ((await md5(s)) === MD5_174[s]) changed.push(s);
    check('E-1 175 applies on 174; a second apply is refused by the preflight; the three functions changed and keep SECURITY DEFINER, search_path and no anon / authenticated EXECUTE',
      /IMPORTER_FIXPACK_175_PREFLIGHT/.test(again || '') && changed.length === 0 && sec.length === 3 && sec.every((r) => r.prosecdef && (r.proconfig || []).includes('search_path=public, pg_temp') && !r.anon && !r.auth), JSON.stringify({ again, changed, sec }));
    check('E-1 the freeze check, the checksum and the item shape check (Gate 1) keep their md5', Object.entries(UNTOUCHED).every(([s, m]) => before[s] === m), JSON.stringify(before));
  });
  for (const [name, fn] of Object.entries(SCENARIOS)) await scenario(name, fn);
  // E-3 against 174: the bug this migration fixes
  await scenario('E-3-174', async () => {
    must(await imp(item({ stem: ODD, options: ['apple', 'mango', 'carrot', 'banana'], correct: 'C' })));
    const second = await imp(item({ stem: ODD, options: ['red', 'blue', 'green', 'chair'], correct: 'D' }));
    check('E-3 control: on 174 the second "Find the odd one out." is refused (the bug 175 fixes)', DUP.test(second || ''), second || 'accepted');
  }, { with175: false });
  // E-9: no data change
  await scenario('E-9', async () => {
    // a few rows so the counts are not trivially 0
    must(await imp(item()));
    must(await imp(item({ stem: ODD, options: ['apple', 'mango', 'carrot', 'banana'], correct: 'C' })));
    const before = await counts();
    await c.query(sql.replace(/DO \$pre\$[\s\S]*?\$pre\$;/, '')); // re-apply the bodies (the preflight would refuse a second apply)
    const after = await counts();
    check('E-9 the migration writes no row: questions, question_versions, question_options, question_sources unchanged', JSON.stringify(before) === JSON.stringify(after) && Number(before.v) === 2, JSON.stringify({ before, after }));
  });
  // E-10: the rollback
  await scenario('E-10', async () => {
    await c.query(ROLL);
    const back = [];
    for (const [s, m] of Object.entries(MD5_174)) if ((await md5(s)) !== m) back.push(s);
    must(await imp(item({ stem: ODD, options: ['apple', 'mango', 'carrot', 'banana'], correct: 'C' })));
    const second = await imp(item({ stem: ODD, options: ['red', 'blue', 'green', 'chair'], correct: 'D' }));
    check('E-10 the rollback restores the three 174 definitions (md5) and the 174 rule', back.length === 0 && DUP.test(second || ''), JSON.stringify({ back, second }));
  });

  // negative controls: each weakened 175 must fail the named checks
  const optionClause = /\n\s+AND \(SELECT array_agg\(public\.fn_question_stem_checksum\(COALESCE\(so\.option_text[^\n]*IS NOT DISTINCT FROM v_options/g;
  const NEG = [
    ['N-1 without the option-set clause', (s) => s.replace(optionClause, ''), ['E-3', 'E-6', 'E-7']],
    ['N-2 without the answer test (every same-checksum copy is a duplicate)', (s) => s.replace(/IF v_dup IS NOT NULL AND v_dup_same_answer THEN/g, 'IF v_dup IS NOT NULL THEN'), ['E-4', 'E-5', 'E-6', 'E-7']],
  ];
  for (const [name, change, want] of NEG) {
    const weak = change(MIG);
    if (weak === MIG) {
      check(`${name}: the change applies`, false, 'the pattern did not match');
      continue;
    }
    sql = weak;
    collect = [];
    for (const k of want) await scenario(k, SCENARIOS[k]);
    const caught = [...new Set(collect)];
    collect = null;
    sql = MIG;
    check(`${name}: caught by ${want.join(', ')}`, want.every((k) => caught.includes(k)), `caught: ${caught.join(', ') || 'none'}`);
  }

  console.log(`\nIMPORTER-FIXPACK LOCAL-PG: ${passed}/${passed + failed} passed`);
  await c.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});
