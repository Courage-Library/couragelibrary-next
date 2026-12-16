#!/usr/bin/env node
/**
 * BULK-IMPORT-IMAGES — LOCAL-PG gate for the migration 173 draft (the four Question Factory functions store images).
 * Runs ONLY against the throwaway local PostgreSQL on 127.0.0.1 (scripts/db/local-pg.cjs); the project database is never
 * contacted. Every scenario applies the draft inside its own transaction and ROLLS IT BACK.
 *   Q-1 the draft applies on the live definitions (its md5 preflight + its own proof block); a second apply is refused
 *   Q-2 bulk import: figure + four option images stored; options_type 'image'; a mixed question is 'text' + images
 *   Q-3 a text-only question is stored exactly as before 173: same columns, same checksum
 *   Q-4 fingerprint: app text (lib/images/question-image.ts) → fn_question_stem_checksum = the stored checksum
 *   Q-5 duplicates: same wording + same figures refused (also with the options in another order); other figures accepted
 *   Q-6 every address outside our bucket is refused by the database too; AI_EXTERNAL with an image is refused
 *   Q-7 edit a draft: images kept, changed and removed as the payload says; checksum follows; an edit to a duplicate refused
 *   Q-8 a revision stores its images
 *   Q-9 the rollback restores the four definitions (md5), and refuses while an editable draft has an image
 *   Q-10 negative controls: on the functions as they are today, an image is refused and the checks above would fail
 * Usage: node scripts/db/test-question-images-local.cjs [--port=54329]
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54329);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const migration = () => {
  const n = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).find((f) => /_question_images\.sql$/.test(f));
  return n ? read(`supabase/migrations/${n}`) : read('docs/database/drafts/173_draft_question_images.sql');
};
const rollback = () => (fs.existsSync(path.join(ROOT, 'docs/database/rollback/173_rollback.sql')) ? read('docs/database/rollback/173_rollback.sql') : read('docs/database/drafts/173_draft_question_images_rollback.sql'));
/** the app's own fingerprint text (pure module; its one import is a constants file) */
function appModule() {
  const load = (f) => {
    const m = { exports: {} };
    const js = ts.transpileModule(read(f), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('module', 'exports', 'require', js)(m, m.exports, (id) => load(`${id.replace('@/', '')}.ts`));
    return m.exports;
  };
  return load('lib/images/question-image.ts');
}

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 500)}`}`);
};

(async () => {
  const { duplicateText } = appModule();
  const MIG = migration();
  const ROLL = rollback();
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
  const scenario = async (name, fn, { with173 = true } = {}) => {
    await safeBegin(c);
    try {
      if (with173) await c.query(MIG);
      await fn();
    } catch (e) {
      check(name, false, e.message);
    } finally {
      await c.query('ROLLBACK');
    }
  };
  const [topic] = await q(`select t.id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' order by t.id limit 1`);
  const [exam] = await q(`select e.id from public.exams e join public.exam_categories ec on ec.id = e.category_id where not ec.is_internal order by e.slug limit 1`);
  if (!topic || !exam) {
    console.log('BLOCKED: no topic / exam in the local data');
    process.exit(2);
  }
  const actor = '00000000-0000-4000-8000-0000000000aa';
  const h = (ch) => ch.repeat(64);
  const url = (hash) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${hash}.webp`;
  const KEYS = ['A', 'B', 'C', 'D'];
  const item = ({ stem = 'Which figure comes next in the series?', figure = null, options = ['alpha', 'beta', 'gamma', 'delta'] } = {}) => ({
    client_ref: 'r1', stem, difficulty: 'medium', language: 'en', ...(figure ? { question_image_url: url(figure) } : {}),
    options: options.map((o, i) => (typeof o === 'string' ? { key: KEYS[i], text: o } : { key: KEYS[i], text: o.text ?? '', option_image_url: o.raw ?? url(o.img) })),
    correct_key: 'B', explanation_md: 'Option B is correct by the fixture rule; option A is the trap here.', source_type: 'ORIGINAL', authoring_metadata: {},
  });
  const four = (s) => [...s].map((ch) => ({ img: h(ch) }));
  // the actor is not a real user in the local data (no personal rows are loaded): foreign keys off for the write only
  const call = async (sql, params) => {
    await c.query('SET LOCAL session_replication_role = replica');
    const e = await err(sql, params);
    await c.query('SET LOCAL session_replication_role = origin');
    return e;
  };
  const imp = (it, origin = 'CSV_IMPORT') =>
    call('select public.fn_import_question_drafts($1::jsonb, $2::uuid)', [JSON.stringify({ origin, contract_version: 'v', target_topic_id: topic.id, target_exam_id: exam.id, items: [it] }), actor]);
  const stored = () =>
    q(`select v.id, v.question_id, v.question_text, v.options_type, v.question_image_url, v.content_checksum, v.lifecycle_status,
              (select array_agg(o.option_text order by o.option_key) from public.question_options o where o.question_version_id = v.id) texts,
              (select array_agg(o.option_image_url order by o.option_key) from public.question_options o where o.question_version_id = v.id) images
         from public.question_versions v order by v.version_number, v.created_at, v.id`);
  const appChecksum = async (it) => (await q('select public.fn_question_stem_checksum($1) s', [duplicateText(it.stem, it)]))[0].s;

  await scenario('Q-1', async () => {
    const again = await err(MIG);
    check('Q-1 the draft applies on the live definitions; a second apply is refused by its preflight', /173_PREFLIGHT/.test(again || ''), again || 'accepted twice');
  });
  await scenario('Q-2', async () => {
    const a = item({ figure: h('1'), options: four('abcd') });
    const b = item({ stem: 'Mixed options question', options: ['plain text', { img: h('e') }, { text: 'text and image', img: h('f') }, 'last'] });
    const e1 = await imp(a);
    const r1 = (await stored())[0];
    const e2 = await imp(b);
    const r2 = (await stored()).find((x) => x.question_text.startsWith('Mixed'));
    check('Q-2 figure + four option images stored, options_type image, DRAFT', !e1 && r1.question_image_url === url(h('1')) && r1.images.join() === [...'abcd'].map((x) => url(h(x))).join() && r1.texts.join('') === '' && r1.options_type === 'image' && r1.lifecycle_status === 'DRAFT', e1 || JSON.stringify(r1));
    check('Q-2 mixed: text, image, text + image; options_type text', !e2 && r2.options_type === 'text' && r2.texts.join('|') === 'plain text||text and image|last' && r2.images.filter(Boolean).length === 2 && r2.question_image_url === null, e2 || JSON.stringify(r2));
  });
  const textRow = async () => {
    const e = await imp(item({ stem: 'What is 3.5 × 2 — the “product”?' }));
    if (e) throw new Error(e);
    const [r] = await stored();
    return JSON.stringify([r.question_text, r.options_type, r.question_image_url, r.content_checksum, r.texts, r.images]);
  };
  let before = null;
  await scenario('Q-3', async () => { before = await textRow(); }, { with173: false });
  await scenario('Q-3', async () => {
    const after = await textRow();
    check('Q-3 a text-only question is stored exactly as before 173 (columns and checksum)', before !== null && after === before, `${before} ≠ ${after}`);
  });
  await scenario('Q-4', async () => {
    const samples = [item({ figure: h('1') }), item({ stem: 'Only options', options: four('dcba') }), item({ stem: 'Figure + options?', figure: h('9'), options: ['x', { img: h('2') }, { img: h('1') }, 'y'] }), item({ stem: 'Plain' })];
    const bad = [];
    for (const s of samples) {
      const e = await imp(s);
      const r = (await stored()).find((x) => x.question_text === s.stem);
      if (e || r.content_checksum !== (await appChecksum(s))) bad.push(`${s.stem}: ${e || 'checksum differs'}`);
    }
    check(`Q-4 app fingerprint = stored checksum (${samples.length} samples)`, bad.length === 0, bad.join('; '));
  });
  await scenario('Q-5', async () => {
    const first = await imp(item({ figure: h('1'), options: four('abcd') }));
    const same = await imp(item({ figure: h('1'), options: four('abcd') }));
    const reordered = await imp(item({ figure: h('1'), options: four('dcba') }));
    const otherFigure = await imp(item({ figure: h('2'), options: four('abcd') }));
    const otherOption = await imp(item({ figure: h('1'), options: four('abce') }));
    const textOnly = await imp(item());
    const textAgain = await imp(item());
    check('Q-5 same wording + same figures refused, also reordered', !first && /QF_DUPLICATE/.test(same || '') && /QF_DUPLICATE/.test(reordered || ''), JSON.stringify({ first, same, reordered }));
    check('Q-5 same wording + other figures accepted; text-only still refused the second time', !otherFigure && !otherOption && !textOnly && /QF_DUPLICATE/.test(textAgain || ''), JSON.stringify({ otherFigure, otherOption, textOnly, textAgain }));
  });
  await scenario('Q-6', async () => {
    const good = url(h('a'));
    const bad = ['http' + good.slice(5), 'https://example.com/q.webp', good.replace('.supabase.co/', '.supabase.co.example.com/'), good.replace('https://', 'https://user@'), good.replace('.co/', '.co:8443/'), `${good}?x=1`, `${good}#x`, ` ${good}`, `${good}\n`,
      good.replace('/questions/', '/questions/../questions/'), good.replace('/questions/', '/questions/%2e%2e/'), good.replace('/questions/', '/questions//'), good.replace('question-images', 'store-rewards'), good.replace('/questions/', '/rewards/'), good.replace('.webp', '.svg'), good.replace('.webp', '.png'),
      good.replace('.webp', '.webp.svg'), good.replace(h('a'), 'a'.repeat(63)), good.replace(h('a'), 'a'.repeat(65)), good.replace(h('a'), 'A'.repeat(64)), 'javascript:alert(1)', 'data:image/webp;base64,AAAA', `[x](${good})`, `questions/${h('a')}.webp`];
    const passedThrough = [];
    for (const b of bad) {
      const asFigure = await imp({ ...item(), question_image_url: b });
      const asOption = await imp(item({ options: ['a', 'b', 'c', { raw: b }] }));
      if (!/QF_IMAGE_INVALID/.test(asFigure || '') || !/QF_IMAGE_INVALID/.test(asOption || '')) passedThrough.push(b.slice(0, 60));
    }
    const objectValue = await imp({ ...item(), question_image_url: { url: good } });
    const otherKey = await imp({ ...item(), image_url: good });
    const emptyOption = await imp(item({ options: ['a', 'b', 'c', ''] }));
    check(`Q-6 ${bad.length} addresses outside our bucket refused as figure and as option; other shapes and an empty option refused`, passedThrough.length === 0 && /QF_IMAGE_INVALID/.test(objectValue || '') && /unknown image field/.test(otherKey || '') && /empty option text/.test(emptyOption || ''), JSON.stringify({ passedThrough, objectValue, otherKey, emptyOption }));
    const ai = await imp(item({ figure: h('1') }), 'AI_EXTERNAL');
    const aiOption = await imp(item({ options: ['a', 'b', 'c', { img: h('1') }] }), 'AI_EXTERNAL');
    const aiText = await imp(item({ stem: 'AI text question' }), 'AI_EXTERNAL');
    check('Q-6 AI_EXTERNAL: an image is refused, text is accepted', /QF_IMAGE_ORIGIN/.test(ai || '') && /QF_IMAGE_ORIGIN/.test(aiOption || '') && !aiText, JSON.stringify({ ai, aiOption, aiText }));
    check('Q-6 nothing but the AI text question was written', (await stored()).length === 1);
  });
  await scenario('Q-7', async () => {
    await imp(item({ figure: h('1'), options: four('abcd') }));
    await imp(item({ figure: h('2'), options: four('abcd') }));
    const rows = await stored();
    const id = rows.find((r) => r.question_image_url === url(h('1'))).id;
    const edit = (p) => call('select public.fn_update_question_draft($1::uuid, $2::uuid, $3::jsonb)', [id, actor, JSON.stringify(p)]);
    const now = async () => (await stored()).find((r) => r.id === id);
    const e1 = await edit({ ...item({ stem: 'Edited wording', figure: h('1'), options: four('abcd') }) });
    const kept = await now();
    const p2 = item({ stem: 'Edited wording', figure: h('3'), options: ['one', 'two', { img: h('c') }, 'four'] });
    const e2 = await edit(p2);
    const changed = await now();
    const p3 = item({ stem: 'Edited wording' });
    const e3 = await edit(p3);
    const removed = await now();
    const dup = await edit(item({ figure: h('2'), options: four('abcd') }));
    check('Q-7 edit keeps the images that are sent', !e1 && kept.question_image_url === url(h('1')) && kept.images.every(Boolean) && kept.options_type === 'image', e1 || JSON.stringify(kept));
    check('Q-7 edit changes them; the checksum follows', !e2 && changed.question_image_url === url(h('3')) && changed.images.filter(Boolean).length === 1 && changed.options_type === 'text' && changed.content_checksum === (await appChecksum(p2)), e2 || JSON.stringify(changed));
    check('Q-7 edit removes them; text-only checksum again', !e3 && removed.question_image_url === null && removed.images.every((x) => x === null) && removed.content_checksum === (await appChecksum(p3)), e3 || JSON.stringify(removed));
    check('Q-7 an edit to an existing wording + figures is refused', /QF_DUPLICATE/.test(dup || ''), dup || 'accepted');
  });
  await scenario('Q-8', async () => {
    await imp(item());
    const [v] = await stored();
    await c.query('SET LOCAL session_replication_role = replica');
    await c.query(`update public.question_versions set lifecycle_status = 'PUBLISHED', is_current = true where id = $1`, [v.id]);
    await c.query('SET LOCAL session_replication_role = origin');
    const p = item({ figure: h('5'), options: four('abcd') });
    const e = await call('select public.fn_create_question_revision($1::uuid, $2::uuid, $3::jsonb)', [v.question_id, actor, JSON.stringify(p)]);
    const rows = await stored();
    const rev = rows.find((r) => r.lifecycle_status === 'DRAFT');
    check('Q-8 a revision stores its images; the published version is unchanged', !e && rev && rev.question_image_url === url(h('5')) && rev.options_type === 'image' && rev.images.every(Boolean) && rev.content_checksum === (await appChecksum(p)) && rows.find((r) => r.id === v.id).question_image_url === null, e || JSON.stringify(rows));
  });
  await scenario('Q-9', async () => {
    const e = await err(ROLL); // its proof block compares the four md5s with the live definitions
    check('Q-9 the rollback restores the four definitions exactly', !e, e);
    const again = await err(MIG);
    check('Q-9 the draft applies again after the rollback', !again, again);
    await imp(item({ figure: h('1') }));
    const refused = await err(ROLL);
    check('Q-9 the rollback refuses while an editable draft has an image', /173_ROLLBACK/.test(refused || ''), refused || 'accepted');
  });
  await scenario('Q-10', async () => {
    const e = await imp(item({ figure: h('1') }));
    const eo = await imp(item({ options: ['a', 'b', 'c', { text: 'd', img: h('1') }] }));
    check('Q-10 negative control: today’s functions refuse an image (Q-2, Q-4, Q-5, Q-7 and Q-8 would fail)', /images are not accepted/.test(e || '') && /images are not accepted/.test(eo || ''), JSON.stringify({ e, eo }));
  }, { with173: false });

  const [left] = await q('select (select count(*)::int from public.question_versions) v, (select count(*)::int from public.question_import_batches) b');
  check('nothing is left behind (every scenario rolled back)', left.v === 0 && left.b === 0, JSON.stringify(left));
  await c.end();
  console.log(`QUESTION-IMAGES-LOCAL: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  crashed — ${e.message}`);
  process.exit(1);
});
