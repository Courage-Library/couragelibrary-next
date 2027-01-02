/**
 * BULK-IMPORT-IMAGES (owner, 2026-12-16) — questions with figures: the bulk import accepts them, people see them. OFFLINE:
 * no database, no network (storage, fetch and the edge cache are stand-ins; the rules, gates, route and component are real).
 *   I-01 address rule: only https + OUR host + question-images/questions/<64 hex>.webp; everything else is refused
 *   I-02 import: figure, image options and mixed options pass the real gates and reach the database call unchanged
 *   I-03 import refusals: every bad address in every place; a missing file; a failed or absent storage lookup; an external AI
 *   I-04 text-only rows: the same database call as before, no storage lookup; a link typed into a text stays text
 *   I-05 duplicates (option B): same wording + same figures refused (options in any order); other figures = a warning
 *   I-06 migration 173 draft: four function bodies only, live md5 preflight, the same address rule, no rights changed; its
 *        rollback holds the applied bodies of 063 / 158 byte for byte (behaviour: scripts/db/test-question-images-local.cjs)
 *   I-07 own address: the route serves only the exact name, immutable; 404 for anything else; nothing of the visitor is sent
 *   I-08 QuestionImage: loads only our own address, fixed box, white backing, alt text, lazy / eager, at most 1600 px
 *   I-09 every screen that shows a question uses QuestionImage; no other question <img> is left
 *   I-10 answer safety: practice and drill payloads gain image addresses and nothing else; the image read asks for no answer
 *   I-11 editing keeps the images; the importer's texts say what is accepted
 * Every rule has negative controls: a broken copy of the source must fail it.
 * Run: node scripts/test_bulk_import_images.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
/** the rule must fail on each broken copy: [label, file, from, to] */
async function controls(rule, list) {
  for (const [label, file, from, to] of list) {
    const src = read(file);
    if (!src.includes(from)) throw new Error(`negative control setup: "${from.slice(0, 70)}" is not in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.split(from).join(to) });
    } catch (e) {
      if (process.env.GATE_DEBUG) console.log(`    [${label}] ${e.message}`);
      threw = true;
    }
    assert(threw, `negative control did not fire: ${label}`);
  }
  return list.length;
}
function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const js = ts.transpileModule(overrides[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      const t = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/') : null;
      if (t === null) return require(id);
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return load(cand);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const RULES = 'lib/images/question-image.ts';
const GATES = 'services/question-factory/question-validation.service.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';
const IMP = 'services/question-factory/question-factory-importer.service.ts';
const MEDIA = 'lib/images/question-media.ts';
const ROUTE = 'app/media/questions/[file]/route.ts';
const IMAGE = 'components/questions/question-image.tsx';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';

const h = (c) => c.repeat(64);
const HOST = 'https://projectref.supabase.co';
const PATH = '/storage/v1/object/public/question-images/questions/';
const url = (c) => `${HOST}${PATH}${h(c)}.webp`;
const GOOD = url('a');
/** every address that must never become an image */
const BAD = {
  'http': GOOD.replace('https', 'http'),
  'another host': 'https://example.com/q1.webp',
  'another host, our path': GOOD.replace(HOST, 'https://example.com'),
  'another project on the same storage': GOOD.replace('projectref', 'otherref'),
  'a look-alike host': GOOD.replace('.supabase.co/', '.supabase.co.example.com/'),
  'a user part': GOOD.replace('https://', 'https://projectref.supabase.co@example.com/'),
  'a port': GOOD.replace('.co/', '.co:8443/'),
  'upper-case host': GOOD.replace('projectref', 'PROJECTREF'),
  'data:': 'data:image/webp;base64,UklGRg==',
  'javascript:': 'javascript:alert(1)',
  'blob:': 'blob:https://example.com/1',
  'a protocol-relative link': `//projectref.supabase.co${PATH}${h('a')}.webp`,
  'a markdown link': `[fig](${GOOD})`,
  'a markdown image': `![fig](${GOOD})`,
  'a relative path': `questions/${h('a')}.webp`,
  'a root path': `${PATH}${h('a')}.webp`,
  'a query': `${GOOD}?token=1`,
  'a fragment': `${GOOD}#a`,
  '..': GOOD.replace('/questions/', '/questions/../questions/'),
  '%2e%2e': GOOD.replace('/questions/', '/questions/%2e%2e/questions/'),
  'a double slash': GOOD.replace('/questions/', '/questions//'),
  'a backslash': GOOD.replace('/questions/', '/questions\\'),
  'another bucket': GOOD.replace('question-images', 'store-rewards'),
  'another folder': GOOD.replace('/questions/', '/rewards/'),
  'the signed path': GOOD.replace('/public/', '/sign/'),
  '63 characters': GOOD.replace(h('a'), 'a'.repeat(63)),
  '65 characters': GOOD.replace(h('a'), 'a'.repeat(65)),
  'upper-case name': GOOD.replace(h('a'), 'A'.repeat(64)),
  'a name that is not hex': GOOD.replace(h('a'), 'g'.repeat(64)),
  '.svg': GOOD.replace('.webp', '.svg'),
  '.png': GOOD.replace('.webp', '.png'),
  '.webp.svg': GOOD.replace('.webp', '.webp.svg'),
  'text after the address': `${GOOD} x`,
};

// --------------------------------------------------------------------------------------------------------- the import, real
const row = (patch = {}) => ({
  question_text: 'Which figure comes next in the series?', options: JSON.stringify({ A: 'alpha', B: 'beta', C: 'gamma', D: 'delta' }), options_type: 'text', correct_answer: 'B', difficulty: 'easy',
  topic: 't', explanation: 'Each figure turns by a quarter, so the one after it is the second option.', question_image: '', is_active: 'true', language: 'english', ...patch,
});
const opts = (a, b, c, d) => JSON.stringify({ A: a, B: b, C: c, D: d });
/** rows → the real CSV mapping, gates and importer; returns the report and what would be sent to the database */
async function importRows(rows, { origin = 'CSV_IMPORT', overrides = {}, missing = [], lookup, existing = [], noLookup = false } = {}) {
  const load = loader({ 'server-only': {} }, overrides);
  const { csvRowToItem } = load(CSV);
  const { QuestionFactoryImporterService } = load(IMP);
  const { QUESTION_CONTRACT_VERSION, QUESTION_SPEC_VERSION } = load('types/question-factory.ts');
  const sent = [];
  const asked = [];
  const stems = [];
  const supabase = {
    from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
    rpc: async (fn, args) => {
      sent.push([fn, args]);
      return { data: { success: true, batch_id: 'b', items: [] }, error: null };
    },
  };
  const lookups = {
    resolveTarget: async () => ({ ok: true, errors: [] }),
    rebuildContextHash: async () => h('0'),
    resolveExamSlug: async () => null,
    findExactDuplicates: async (_t, list) => {
      stems.push(...list);
      return list.map((s, index) => ({ index, checksum: s, duplicateVersionId: null }));
    },
    listExistingStems: async () => existing,
    listExamStems: async () => [],
    ...(noLookup ? {} : { findMissingImages: async (hashes) => { asked.push(...hashes); return lookup ? lookup(hashes) : hashes.filter((x) => missing.includes(x)); } }),
  };
  const id = '00000000-0000-4000-8000-000000000001';
  const items = rows.map((r, i) => csvRowToItem(r, i + 1));
  const res = await QuestionFactoryImporterService.run({
    mode: 'commit', origin, actorId: id, supabase, lookups,
    spec: { specVersion: QUESTION_SPEC_VERSION, contractVersion: QUESTION_CONTRACT_VERSION, contextHash: h('0'), target: { topicId: id, examId: id }, items },
  });
  return { items: res.report.items, errors: res.report.errors ?? [], rpc: sent[0] ? sent[0][1].p_batch.items : [], asked, stems };
}
const refusedFor = (r, re) => r.rpc.length === 0 && r.items.length > 0 && r.items.every((i) => !i.passed) && r.items.some((i) => i.errors.some((e) => re.test(e)));

async function ruleAddress(overrides = {}) {
  const { storedQuestionImageHash, questionImageSrc } = loader({}, overrides)(RULES);
  assert(storedQuestionImageHash(GOOD) === h('a'), 'our own stored image is refused');
  assert(questionImageSrc(GOOD) === `/media/questions/${h('a')}.webp` && questionImageSrc(`/media/questions/${h('a')}.webp`) === `/media/questions/${h('a')}.webp`, 'the own address');
  const through = Object.entries(BAD).filter(([, v]) => storedQuestionImageHash(v) !== null || questionImageSrc(v) !== null).map(([k]) => k);
  for (const v of [null, undefined, '', 5, {}, [GOOD], `/media/questions/../${h('a')}.webp`, `/media/questions/${h('a')}.webp?x`, `/media/logos/${h('a')}.webp`]) if (questionImageSrc(v) !== null) through.push(`value ${String(v).slice(0, 40)}`);
  assert(through.length === 0, `accepted: ${through.join(', ')}`);
  for (const host of ['', 'http://projectref.supabase.co', 'https://']) assert(storedQuestionImageHash(GOOD, host) === null, `accepted without our host (${host})`);
}

async function ruleImport(overrides = {}) {
  const rows = [
    row({ question_text: 'A figure question', question_image: ` ${GOOD} ` }),
    row({ question_text: 'Image options only', options_type: 'image', options: opts(url('1'), url('2'), url('3'), url('4')) }),
    row({ question_text: 'Mixed options here', options_type: 'mixed', options: opts('A triangle', url('5'), { text: 'Figure (iii)', image: url('6') }, 'Ratio: 3:4'), question_image: url('7') }),
  ];
  const r = await importRows(rows, { overrides });
  assert(r.rpc.length === 3, `refused: ${r.items.flatMap((i) => i.errors).join(' ') || r.errors.join(' ')}`);
  const [fig, img, mix] = r.rpc;
  assert(fig.question_image_url === GOOD && fig.options.every((o) => Object.keys(o).join() === 'key,text'), 'figure question payload');
  assert(!('question_image_url' in img) && img.options.map((o) => o.option_image_url).join() === ['1', '2', '3', '4'].map(url).join() && img.options.every((o) => o.text === ''), 'image options payload');
  assert(mix.question_image_url === url('7') && JSON.stringify(mix.options) === JSON.stringify([{ key: 'A', text: 'A triangle' }, { key: 'B', text: '', option_image_url: url('5') }, { key: 'C', text: 'Figure (iii)', option_image_url: url('6') }, { key: 'D', text: 'Ratio: 3:4' }]), `mixed payload ${JSON.stringify(mix.options)}`);
  assert(r.asked.length === 8 && new Set(r.asked).size === 8, `storage asked about ${r.asked.length} images (expected 8)`);
}

async function ruleRefusals(overrides = {}) {
  const through = [];
  let n = 0;
  for (const [k, bad] of Object.entries(BAD)) {
    const forms = {
      question_image: row({ question_image: bad }),
      'image option': row({ options_type: 'image', options: opts(url('1'), url('2'), url('3'), bad) }),
      'mixed option object': row({ options_type: 'mixed', options: opts('one', 'two', 'three', { text: 'four', image: bad }) }),
      // a sentence that contains a link is text in a mixed option (as it is in the question text), never an image
      ...(k === 'text after the address' ? {} : { 'mixed option': row({ options_type: 'mixed', options: opts('one', 'two', 'three', bad) }) }),
    };
    for (const [f, r0] of Object.entries(forms)) {
      n++;
      const r = await importRows([r0], { overrides });
      if (!refusedFor(r, /not one of our uploaded images/)) through.push(`${k} as ${f}`);
    }
  }
  assert(through.length === 0, `imported: ${through.join('; ')}`);
  const good = row({ question_image: GOOD, options_type: 'image', options: opts(url('1'), url('2'), url('3'), url('4')) });
  const must = async (label, opt, re, r0 = good) => {
    n++;
    assert(refusedFor(await importRows([r0], { overrides, ...opt }), re), label);
  };
  await must('a missing figure file was accepted', { missing: [h('a')] }, /question_image was not found/);
  await must('a missing option file was accepted', { missing: [h('3')] }, /Option C image was not found/);
  await must('a failed storage lookup was accepted', { lookup: () => { throw new Error('timeout'); } }, /Image lookup failed \(fail-closed\)/);
  await must('a malformed storage answer was accepted', { lookup: () => null }, /Image lookup failed \(fail-closed\)/);
  await must('images were accepted without a storage lookup', { noLookup: true }, /Image lookup failed \(fail-closed\)/);
  await must('an external AI supplied an image', { origin: 'AI_EXTERNAL' }, /Image fields are not accepted here/);
  await must('two options with the same image', {}, /Duplicate option image/, row({ options_type: 'image', options: opts(url('1'), url('2'), url('1'), url('4')) }));
  await must('an image option without a link', {}, /not one of our uploaded images/, row({ options_type: 'image', options: opts(url('1'), url('2'), url('3'), '') }));
  await must('a text option left empty', {}, /./, row({ options_type: 'mixed', options: opts(url('1'), 'x', 'y', '') }));
  await must('a markdown image inside the question text', {}, /an image inside the text is not accepted/, row({ question_text: `Find it ![f](${GOOD})` }));
  const mixedBatch = await importRows([row({ question_text: 'Good one', question_image: url('1') }), row({ question_text: 'Another wording entirely', question_image: BAD['another host'] })], { overrides });
  assert(mixedBatch.rpc.length === 1 && mixedBatch.rpc[0].stem === 'Good one', 'a bad row must not stop or join the good one');
  return n;
}

async function ruleTextOnly(overrides = {}) {
  const r = await importRows([row({ question_text: `See ${GOOD} for the plan` }), row({ question_text: 'Text type keeps its links as text', options: opts('one', `two ${GOOD}`, 'three', GOOD) })], { overrides });
  assert(r.rpc.length === 2, `refused: ${r.items.flatMap((i) => i.errors).join(' ')}`);
  assert(r.asked.length === 0, 'storage was asked for a text-only row');
  assert(r.rpc.every((i) => !('question_image_url' in i) && i.options.every((o) => Object.keys(o).join() === 'key,text')), 'a text-only row carries an image field');
  assert(r.rpc[0].stem.includes(GOOD) && r.rpc[1].options[3].text === GOOD, 'a link typed into the text did not stay text');
  assert(r.stems[0] === r.rpc[0].stem && r.stems[1] === r.rpc[1].stem, 'the duplicate check of a text-only row is not the wording alone');
}

async function ruleDuplicates(overrides = {}) {
  const series = (figure, options = ['1', '2', '3', '4']) => row({ question_image: url(figure), options_type: 'image', options: opts(...options.map(url)) });
  const warned = (i) => i.passed && i.warnings.some((w) => /Same wording as .* but different figures/.test(w));
  let r = await importRows([series('a'), series('a'), series('a', ['4', '3', '2', '1'])], { overrides });
  assert(r.rpc.length === 1 && /duplicate/i.test(r.items[1].errors.join()) && /duplicate/i.test(r.items[2].errors.join()), 'the same wording + the same figures (also reordered) must be refused');
  r = await importRows([series('a'), series('b'), series('a', ['1', '2', '3', '5'])], { overrides });
  assert(r.rpc.length === 3 && warned(r.items[1]) && warned(r.items[2]), `other figures must be a warning: ${r.items.flatMap((i) => i.errors).join(' ')}`);
  assert(new Set(r.stems).size === 3 && r.stems.every((s) => s.includes('qimg')), 'the database is asked about the wording without the figures');
  const { figureKey } = loader({}, overrides)(RULES);
  const stem = row().question_text;
  r = await importRows([series('a')], { overrides, existing: [{ versionId: '11111111-aaaa', stem, figures: figureKey({ question_image_url: url('b') }) }] });
  assert(r.rpc.length === 1 && warned(r.items[0]), 'bank: other figures must be a warning');
  // IMPORTER-FIXPACK (owner rule 17 Dec 2026): a close copy is never refused — the same figure and all 4 options = "Likely duplicate"
  const stored = (o = {}) => ({ versionId: '1', questionId: '00000000-0000-4000-8000-0000000000b1', stem, figures: figureKey({ question_image_url: url('b') }), options: ['alpha', 'beta', 'gamma', 'delta'].map((text, i) => ({ key: 'ABCD'[i], text, option_image_url: null })), correctKey: 'B', ...o });
  r = await importRows([row({ question_image: url('b') })], { overrides, existing: [stored({ stem: stem.replace('the series', 'this series') })] });
  assert(r.rpc.length === 1 && r.items[0].passed && r.items[0].warnings.some((w) => /^(?:\[GATE_5_ANTI_DUPLICATE\] )?Likely duplicate \(0\.\d\d\): all 4 options are the same/.test(w)), `bank: a close copy with the same figure and options must warn: ${r.items[0].errors.concat(r.items[0].warnings).join(' ')}`);
  // the same wording, figure and options: refused (same answer = exact duplicate; another answer = conflicting answer)
  r = await importRows([row({ question_image: url('b') })], { overrides, existing: [stored()] });
  assert(r.rpc.length === 0 && /Exact duplicate/.test(r.items[0].errors.join(' ')), `bank: the same question must be refused: ${r.items[0].errors.join(' ')}`);
  r = await importRows([row({ question_image: url('b') })], { overrides, existing: [stored({ correctKey: 'C' })] });
  assert(r.rpc.length === 0 && /Conflicting answer/i.test(r.items[0].errors.join(' ')), `bank: another right answer must be refused as conflicting: ${r.items[0].errors.join(' ')}`);
  r = await importRows([row()], { overrides, existing: [{ versionId: '1', stem }] });
  assert(r.rpc.length === 0, 'text-only: the same wording must still be refused');
}

function migrationFiles() {
  const released = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).find((f) => /_question_images\.sql$/.test(f));
  return released
    ? { MIG: `supabase/migrations/${released}`, ROLL: 'docs/database/rollback/173_rollback.sql' }
    : { MIG: 'docs/database/drafts/173_draft_question_images.sql', ROLL: 'docs/database/drafts/173_draft_question_images_rollback.sql' };
}
function ruleMigration(files = {}) {
  const get = (f) => files[f] ?? read(f);
  const { MIG, ROLL } = migrationFiles();
  const FOUR = ['fn_create_question_revision', 'fn_import_question_drafts', 'fn_qf_assert_item_shape', 'fn_update_question_draft'];
  const sql = get(MIG).replace(/--.*$/gm, '');
  const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]).sort();
  assert(fns.join() === FOUR.join(), `functions: ${fns.join()}`);
  // outside the four function bodies: only DO blocks (the preflight and the proof)
  const outside = sql.replace(/CREATE OR REPLACE FUNCTION[\s\S]*?\n(\$\$|\$function\$);/g, '');
  const statements = outside.replace(/DO (\$\w*\$)[\s\S]*?\1( LANGUAGE \w+)?;/g, '').trim();
  assert(statements === '', `more than function bodies: ${statements.slice(0, 120)}`);
  assert(!/\b(ALTER|DROP|GRANT|REVOKE|TRUNCATE|INSERT INTO|DELETE FROM|UPDATE public|EXECUTE format)\b/i.test(outside), 'the DO blocks change something');
  const ddl = /\b(ALTER TABLE|DROP |GRANT |REVOKE |TRUNCATE|CREATE TABLE|CREATE POLICY|DELETE FROM public\.(?!question_options))/i.exec(sql);
  assert(!ddl, `a function body holds ${ddl && ddl[0]}`);
  for (const md5 of ['3256772a0cb95fbc05ce5ddd2d7500d6', 'b56259538856e9f9250c8869a2416685', '30931da02324409ffc4a168205fcfb9b', 'bbb1a252c7a191a58af5a48096a0df15']) assert(sql.includes(md5) && get(ROLL).includes(md5), `md5 ${md5.slice(0, 8)} is not checked`);
  const patterns = [...new Set([...sql.matchAll(/'(\^https:[^']+)'/g)].map((m) => m[1]))];
  assert(patterns.length === 1, `address patterns: ${patterns.length}`);
  const re = new RegExp(patterns[0]);
  assert(re.test(GOOD), 'the database refuses our own address');
  // the database cannot know which project it is in, so "another project" is the app's check (I-01, I-03); the rest is both's
  const through = Object.entries(BAD).filter(([k, v]) => k !== 'another project on the same storage' && re.test(v)).map(([k]) => k);
  assert(through.length === 0, `the database accepts: ${through.join(', ')}`);
  assert(/v_origin = 'AI_EXTERNAL'[\s\S]{0,400}QF_IMAGE_ORIGIN/.test(sql), 'the database accepts an image from an external AI');
  const cut = (s, name, end) => s.slice(s.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`), s.indexOf(end, s.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)) + end.length);
  const m63 = read('supabase/migrations/20261012000063_qf1_question_factory_core.sql');
  const m158 = read('supabase/migrations/20261206000158_exam_question_link_1.sql');
  const head = (s) => s.slice(0, s.search(/AS \$(function)?\$/i));
  for (const f of FOUR) {
    const want = f === 'fn_import_question_drafts' ? cut(m158, f, '\n$function$;') : cut(m63, f, '\n$$;');
    assert(want.length > 300 && get(ROLL).includes(want), `rollback: ${f} is not the applied body`);
    const now = get(MIG).slice(get(MIG).indexOf(`CREATE OR REPLACE FUNCTION public.${f}(`));
    assert(now.startsWith(head(want)), `${f}: the signature, SECURITY or search_path line changed`);
  }
  assert(/ROLLBACK-CHAIN: run first: none/.test(get(ROLL)), 'the rollback does not state its chain');
}

const WEBP = new Uint8Array([...Buffer.from('RIFF'), 10, 0, 0, 0, ...Buffer.from('WEBPVP8 '), 1, 2, 3, 4]);
async function ruleRoute(overrides = {}) {
  const { GET } = loader({}, overrides)(ROUTE);
  const realFetch = globalThis.fetch;
  const hadCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const calls = [];
  const store = new Map();
  let answer = () => new Response(WEBP, { status: 200, headers: { 'Content-Type': 'image/webp', 'Set-Cookie': 'a=b' } });
  globalThis.fetch = async (u, init) => {
    calls.push([String(u), init]);
    return answer();
  };
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: { match: async (k) => store.get(k)?.clone(), put: async (k, r) => void store.set(k, r) } } });
  const get = (file, search = '') => GET(new Request(`https://couragelibrary.in/media/questions/${file}${search}`, { headers: { cookie: 'session=secret' } }), { params: Promise.resolve({ file: decodeURIComponent(file) }) });
  try {
    const name = `${h('a')}.webp`;
    const ok = await get(name);
    assert(ok.status === 200 && ok.headers.get('content-type') === 'image/webp' && ok.headers.get('cache-control') === 'public, max-age=31536000, immutable', `our image: ${ok.status} ${ok.headers.get('cache-control')}`);
    assert(!ok.headers.get('set-cookie') && Buffer.from(await ok.arrayBuffer()).equals(Buffer.from(WEBP)), 'not exactly the stored bytes');
    assert(calls.length === 1 && calls[0][0] === GOOD, 'another address was asked');
    assert(!calls[0][1].headers && calls[0][1].redirect === 'manual' && calls[0][1].cache === 'no-store', 'the visitor’s headers, a redirect or the data cache');
    assert((await get(name)).status === 200 && calls.length === 1, 'the edge copy is not used: storage is read again');
    const bad = [`${h('a')}.png`, `${h('a')}.svg`, `${h('a')}.webp.svg`, `${h('a')}`, `${'a'.repeat(63)}.webp`, `${'a'.repeat(65)}.webp`, `${'A'.repeat(64)}.webp`, 'x.webp', `..%2F${h('b')}.webp`, `%2e%2e%2frewards%2f${h('b')}.webp`, `${h('b')}.webp%00`, `${h('b')}.webp%0a`];
    for (const f of bad) {
      const r = await get(f);
      assert(r.status === 404 && r.headers.get('cache-control') === 'no-store', `${f.slice(0, 20)}… answered ${r.status}`);
    }
    assert((await get(name, '?x=1')).status === 404, 'a query string is served');
    assert(calls.length === 1, 'storage was asked for a refused name');
    const fresh = `${h('c')}.webp`;
    for (const [label, make, want] of [
      ['a missing file', () => new Response('{"error":"not_found"}', { status: 400 }), 404],
      ['a file that is not WebP', () => new Response('<svg onload=alert(1)>', { status: 200, headers: { 'Content-Type': 'image/webp' } }), 404],
      ['storage busy', () => new Response('', { status: 429 }), 502],
      ['storage down', () => new Response('', { status: 503 }), 502],
      ['a redirect', () => new Response(null, { status: 302, headers: { Location: 'https://example.com/x.webp' } }), 502],
      ['no answer', () => { throw new Error('reset'); }, 502],
    ]) {
      answer = make;
      const r = await get(fresh);
      assert(r.status === want && r.headers.get('cache-control') === 'no-store', `${label}: ${r.status} ${r.headers.get('cache-control')}`);
    }
    assert(store.size === 1, 'a failure was kept at the edge');
    return bad.length + 7;
  } finally {
    globalThis.fetch = realFetch;
    if (hadCaches) Object.defineProperty(globalThis, 'caches', hadCaches);
    else delete globalThis.caches;
  }
}

function ruleComponent(overrides = {}) {
  const own = code(overrides[IMAGE] ?? read(IMAGE));
  assert(/if \(img\?\.complete && img\.naturalWidth === 0\) setFailed\(true\);/.test(own) && /<img ref=\{checkLoaded\}/.test(own) && /onError=\{\(\) => setFailed\(true\)\}/.test(own), 'an image that failed before the page was ready shows no note');
  const C = loader({}, overrides)(IMAGE);
  const { figureAlt, optionImageAlt } = loader({}, overrides)(RULES);
  // server pages import this file too: from a "use client" file only components may be exported (calling a helper crashes the page)
  const exported = [...own.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  assert(exported.join() === 'QuestionImage,EnlargeImageButton', `the client file exports more than components: ${exported}`);
  const html = (props) => renderToStaticMarkup(React.createElement(C.QuestionImage, props));
  const fig = html({ src: GOOD, alt: figureAlt(12) });
  assert(/<img [^>]*src="\/media\/questions\/a{64}\.webp"/.test(fig) && !fig.includes('supabase'), 'not loaded from our own address');
  assert(/alt="Figure for question 12"/.test(fig) && /aria-label="Figure for question 12\. Enlarge"/.test(fig), 'alt text / enlarge label');
  assert(/loading="lazy"/.test(fig) && /loading="eager"/.test(html({ src: GOOD, alt: 'x', eager: true })), 'lazy / eager');
  assert(/aspect-\[16\/9\]/.test(fig) && /max-w-\[1600px\]/.test(fig) && /object-scale-down/.test(fig), 'fixed box / 1600 px / never stretched');
  assert(/<button[^>]*class="[^"]*\bbg-white\b/.test(fig), 'no white backing');
  const option = html({ src: GOOD, alt: optionImageAlt('A'), kind: 'option', zoom: false });
  assert(/alt="Option A image"/.test(option) && /aspect-\[2\/1\]/.test(option) && !/<button/.test(option), 'an option image inside a control must not be a button');
  for (const v of [null, undefined, '']) assert(html({ src: v, alt: 'x' }) === '', 'something is drawn without an image');
  for (const [k, v] of Object.entries(BAD)) {
    const out = html({ src: v, alt: 'x' });
    assert(!/<img|src=|url\(/.test(out) && /not available/.test(out), `${k} is loaded`);
    assert(renderToStaticMarkup(React.createElement(C.EnlargeImageButton, { src: v, alt: 'x' })) === '', `${k} can be enlarged`);
  }
}

const SCREENS = {
  'components/assessment/question-renderer.tsx': 'exam, adaptive',
  'components/assessment/question-options.tsx': 'exam options',
  // UI-3 (owner D5, 1 Jan 2027): practice, Memory Lock, the drill and the result review draw a question through the ONE
  // answer player — its stem draws the figure, its option list the option images (wiring: PLAYER_USERS below)
  'components/student/answer/question-stem.tsx': 'answer player figure (practice, drill, result review)',
  'components/student/answer/option-list.tsx': 'answer player options (practice, drill, result review; answer-options.tsx adds the marks)',
  'components/ui/domain/question-renderer.tsx': 'admin: Bank, Review, bulk preview',
  'app/(site)/mistakes/[id]/page.tsx': 'Mistake Vault question',
  'components/questions/corrected-version.tsx': 'corrected version',
  'components/mistakes/mistake-drill-result.tsx': 'drill result',
};
function ruleScreens(files = {}) {
  const get = (f) => files[f] ?? read(f);
  for (const [f, what] of Object.entries(SCREENS)) {
    const s = code(get(f));
    // the two exam player parts show one image each (the figure / the options); every other screen shows both
    const want = /assessment\/question-(renderer|options)|student\/answer\//.test(f) ? 1 : 2;
    assert((s.match(/<QuestionImage\b/g) || []).length === want, `${what} (${f}): ${want === 2 ? 'the figure AND the option images' : 'its image'}`);
    assert(!/<img\b/.test(s), `${what} (${f}) has its own <img>`);
  }
  // the player's users pass BOTH the figure and the option images, and draw no image of their own
  const PLAYER_USERS = {
    'components/practice/practice-runner.tsx': [/<QuestionStem [^>]*imageUrl=\{view\.imageUrl\}/, /<AnswerOptions\b/, /options=\{view\.options\}|options=\{[^}]*imageUrl/],
    'components/mistakes/mistake-drill-runner.tsx': [/<QuestionStem [^>]*imageUrl=\{currentQ\.image_url\}/, /<OptionList\b/, /imageUrl: opt\.image_url/],
    'components/assessment/result-review.tsx': [/<QuestionStem [^>]*imageUrl=\{q\.questionImageUrl\}/, /<AnswerOptions\b/, /options=\{q\.options\}/],
  };
  for (const [f, res] of Object.entries(PLAYER_USERS)) {
    const s = code(get(f));
    for (const re of res) assert(re.test(s), `${f}: the answer player does not get the images (${re})`);
    assert(!/<img\b|<QuestionImage\b/.test(s), `${f} draws its own question image`);
  }
  const review = code(get('components/admin/questions/review-queue.tsx'));
  // ADMIN-POLISH-2 (owner OK 28 Dec, #175): the drawer draws the question itself (ReviewQuestionView) with QuestionImage
  assert(
    /<ReviewQuestionView stem=\{d\.stem\} imageUrl=\{d\.imageUrl\} options=\{d\.options\}/.test(review) &&
      /<QuestionImage key=\{imageUrl \?\? "none"\} src=\{imageUrl\} alt=\{figureAlt\(1\)\} \/>/.test(review) &&
      /<QuestionImage key=\{o\.imageUrl \?\? "none"\} src=\{o\.imageUrl \?\? null\} alt=\{optionImageAlt\(o\.key\)\} kind="option" zoom \/>/.test(review),
    'the Review panel does not pass the images',
  );
  const svc = get('services/question-factory/admin-question-factory.service.ts');
  assert(/imageUrl: o\.option_image_url \?\? null/.test(svc) && /imageUrl: data\.question_image_url \?\? null/.test(svc), 'the Review panel does not read the images');
  // an option that can be tapped has its enlarge button NEXT to the control, never inside it
  for (const f of ['components/assessment/question-options.tsx', 'components/student/answer/option-list.tsx']) {
    const s = code(get(f));
    // UI-3: the player closes its label / review row inside a ternary, so the button follows ")}" there
    assert(/zoom=\{false\}/.test(s) && /<\/(button|label|div)>\s*(\)\}\s*)?(\{\s*\}\s*)?<EnlargeImageButton/.test(s), `${f}: the enlarge button is not next to the option`);
  }
  // the tick and the enlarge button have their own column: choosing an option never resizes or covers its image
  for (const [f, re] of [['components/assessment/question-options.tsx', /hasImage && "pr-16 sm:pr-16"[\s\S]*hasImage \? "absolute right-5 top-4"/], ['components/student/answer/option-list.tsx', /o\.imageUrl \? a\.withZoom : ""/]]) assert(re.test(code(get(f))), `${f}: choosing an option resizes its image`);
  // the player's own column for the enlarge button (answer.module.css): the option keeps a right padding, the button sits in it
  const acss = get('components/student/answer/answer.module.css');
  assert(/\.withZoom \{\s*padding-right: (5[6-9]|[6-9]\d)px;/.test(acss) && /\.zoom \{\s*position: absolute;/.test(acss), 'the player: choosing an option resizes its image');
  const tsx = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsx(`${dir}/${e.name}`) : e.name.endsWith('.tsx') ? [`${dir}/${e.name}`] : []));
  const raw = [...tsx('components'), ...tsx('app')].filter((f) => f !== IMAGE && [...code(get(f)).matchAll(/<(?:img|Image)\b[\s\S]{0,200}?src=\{([^}]*)\}/g)].some((m) => /question|option|\bopt\b|\bq\.|figure/i.test(m[1])));
  assert(raw.length === 0, `a question image outside QuestionImage: ${raw.join(', ')}`);
  return Object.keys(SCREENS).length;
}

async function ruleAnswers(overrides = {}) {
  const { toPracticeQuestion } = loader({}, overrides)('lib/practice/engine.ts');
  const version = {
    id: 'v', question_id: 'q', language: 'en', question_text: 'Q', question_image_url: GOOD, options_type: 'image', correct_option_key: 'B', explanation_md: 'secret', question_answers: { correct_option_key: 'B' },
    options: ['A', 'B', 'C', 'D'].map((k, i) => ({ option_key: k, option_text: '', option_image_url: url(String(i + 1)), order_index: i, is_correct: k === 'B' })),
  };
  const p = toPracticeQuestion(version, [{ ...version, id: 'v2', language: 'hi', question_image_url: url('b') }]);
  const text = JSON.stringify(p);
  assert(text.includes(`"imageUrl":"/media/questions/${h('a')}.webp"`) && text.includes(`"imageUrl":"/media/questions/${h('b')}.webp"`) && text.includes(`"imageUrl":"/media/questions/${h('4')}.webp"`), 'practice: an image is missing');
  assert(!/supabase|secret|correct|answer|explanation/i.test(text), 'practice: the payload carries answer data or the storage address');
  assert(p.options.every((o) => Object.keys(o).sort().join() === 'imageUrl,key,text'), 'practice: an option carries more than key, text and image');
  const D = loader({}, overrides)('services/mistakes/drill-payload.ts');
  const stored = D.toPublicDrillQuestions([{ vault_id: 'x', question_id: 'q', question_version_id: 'v', question_text: 'Q', correct_option_key: 'B', image_url: 'https://example.com/x.png', options: [{ id: '1', option_key: 'A', content_text: '', is_correct: false, image_url: 'https://example.com/a.png' }] }]);
  assert(stored.length === 1 && !/example\.com|correct_option|is_correct/.test(JSON.stringify(stored)), 'a stored drill field passes the whitelist');
  const [withIm] = D.withDrillImages(stored, new Map([['v', { imageUrl: '/media/questions/x.webp', options: { A: '/media/questions/y.webp' }, correct_option_key: 'B' }]]));
  const gained = (a, b) => Object.keys(a).filter((k) => !(k in b)).join();
  assert(gained(withIm, stored[0]) === 'image_url' && gained(withIm.options[0], stored[0].options[0]) === 'image_url', 'a drill question gained more than its images');
  const vs = overrides['lib/questions/versions-server.ts'] ?? read('lib/questions/versions-server.ts');
  const fn = code(vs.slice(vs.indexOf('export async function loadVersionImages')));
  assert(/\.select\("id, question_image_url, question_options\(option_key, option_image_url\)"\)/.test(fn) && !/answer|explanation|question_text|correct/.test(fn), 'the image read asks for more than images');
}

async function ruleEdit(files = {}) {
  const get = (f) => files[f] ?? read(f);
  const { toRpcContent } = loader({ 'server-only': {} }, files)(IMP);
  const item = { question_image_url: GOOD, options: [{ key: 'A', text: '', option_image_url: url('1') }, { key: 'B', text: 'b' }] };
  assert(JSON.stringify(toRpcContent(item)) === JSON.stringify(item), 'the database call drops an image');
  const svc = code(get('services/question-factory/admin-question-factory.service.ts'));
  assert(/\.\.\.toRpcContent\(s\),/.test(svc), 'an edit does not send the images');
  const act = code(get('app/(site)/admin/actions.ts'));
  assert(/option_image_url/.test(act) && /question_image_url/.test(act), 'the question form drops the images');
  const bank = code(get('components/admin/admin-question-manager.tsx'));
  assert(/if \(o\.imageUrl\) formData\.append\(`opt\$\{o\.key\}Img`, o\.imageUrl\);/.test(bank), 'the Bank editor drops the option images');
  const review = code(get('components/admin/questions/review-queue.tsx'));
  assert(/question_image_url: imageUrl/.test(review) && /option_image_url: o\.imageUrl/.test(review), 'the Review editor drops the images');
  const bulk = code(get(STUDIO));
  assert(/data-bulk-image-limit/.test(bulk) && /Only images uploaded here are accepted/.test(bulk) && /A plain link typed into the text is imported, but as text: students see the link, not the picture\./.test(bulk) && !/Rows with an image are not imported/.test(bulk), 'the importer’s text');
  const { plainMessage } = loader({}, files)('components/admin/questions/plain-message.ts');
  for (const t of ['Row 2: question_image is not one of our uploaded images. Upload it in the Images step and paste the copied link.', 'Row 2: Image lookup failed (fail-closed): timeout', 'Image fields are not accepted here: question_image_url, options[0].option_image_url.', 'stem: an image inside the text is not accepted; use the image columns.'])
    assert(!/question_image|option_image_url|fail-closed|^stem/.test(plainMessage(t)), `not plain: ${plainMessage(t)}`);
  assert(/LIVE-TEST-IMAGE-COLUMNS/.test(get('docs/ops/BACKLOG.md')), 'the live test / battle entry is not in the backlog');
}

(async () => {
  console.log('BULK-IMPORT-IMAGES · questions with figures — offline gate');
  await test('I-01 only our own stored images are images', async () => {
    await ruleAddress();
    const n = await controls(ruleAddress, [
      ['any host', RULES, 'if (!origin || typeof url !== "string" || !url.startsWith(origin + STORED_PATH)) return null;', 'if (typeof url !== "string" || !url.includes(STORED_PATH)) return null;\n  return questionImageFileHash(url.split("/").pop() ?? "");'],
      ['an open file name', RULES, 'const FILE = /^([0-9a-f]{64})\\.webp$/;', 'const FILE = /([0-9a-f]{64})\\.webp/;'],
      ['any case', RULES, 'const FILE = /^([0-9a-f]{64})\\.webp$/;', 'const FILE = /^([0-9a-f]{64})\\.webp$/i;'],
      ['another bucket', RULES, 'QUESTION_IMAGE_BUCKET = "question-images"', 'QUESTION_IMAGE_BUCKET = "store-rewards"'],
    ]);
    return `${Object.keys(BAD).length} kinds of other address refused; ${n} controls`;
  });
  await test('I-02 figure, image options and mixed options are imported', async () => {
    await ruleImport();
    return `${await controls(ruleImport, [
      ['the figure is dropped', IMP, '...(item.question_image_url ? { question_image_url: item.question_image_url } : {}),', ''],
      ['option images are dropped by gate 2', GATES, '...(o.option_image_url ? { option_image_url: o.option_image_url } : {}),', ''],
      ['a mixed link becomes text', CSV, "type === 'image' || looksLikeImageLink(v)", "type === 'image'"],
    ])} controls`;
  });
  await test('I-03 everything else is refused, and nothing is written', async () => {
    const n = await ruleRefusals();
    const c = await controls(ruleRefusals, [
      ['gate 1 does not check the address', GATES, "refuseImage(raw[QUESTION_IMAGE_FIELD], 'question_image')", 'void 0'],
      ['a missing file is accepted', GATES, 'if (hash === null || missing!.has(hash))', 'if (hash === null)'],
      ['an external AI may send images', GATES, 'const imagesAllowed = IMAGE_ORIGINS.has(options.origin);', 'const imagesAllowed = true;'],
      ['a bad link in a mixed option becomes text', CSV, "type === 'image' || looksLikeImageLink(v)", "type === 'image' || v.startsWith('https://projectref')"],
    ]);
    return `${n} refusals; ${c} controls`;
  });
  await test('I-04 text-only rows are unchanged', async () => {
    await ruleTextOnly();
    return `${await controls(ruleTextOnly, [
      ['links in a text question become images', CSV, 'return withImages ? imageOption(key, v, withImages) : { key, text: str(v) };', "return imageOption(key, v, 'mixed');"],
      ['the fingerprint of a text question changes', RULES, 'return key ? `${stem}\\n${key}` : stem;', 'return `${stem}\\n${key}`;'],
    ])} controls`;
  });
  await test('I-05 duplicates: wording + figures (option B)', async () => {
    await ruleDuplicates();
    return `${await controls(ruleDuplicates, [
      ['figures ignored', RULES, 'return key ? `${stem}\\n${key}` : stem;', 'return stem;'],
      ['option order matters', RULES, '.filter((h): h is string => h !== null).sort();', '.filter((h): h is string => h !== null);'],
      ['the figure is not part of the key', RULES, '...(figure ? [`qimg${figure}`] : []), ', ''],
    ])} controls`;
  });
  await test('I-06 migration 173: four function bodies, nothing else', async () => {
    ruleMigration();
    const { MIG, ROLL } = migrationFiles();
    const n = await controls(async (f) => ruleMigration(f), [
      ['an open address', MIG, "[0-9a-f]{64}\\.webp$'", "[0-9a-f]{64}\\.webp'"],
      ['a grant', MIG, 'CREATE OR REPLACE FUNCTION public.fn_update_question_draft(', 'GRANT EXECUTE ON FUNCTION public.fn_qf_assert_item_shape(jsonb,text) TO authenticated;\nCREATE OR REPLACE FUNCTION public.fn_update_question_draft('],
      ['a column', MIG, 'CREATE OR REPLACE FUNCTION public.fn_update_question_draft(', 'ALTER TABLE public.question_versions ADD COLUMN x text;\nCREATE OR REPLACE FUNCTION public.fn_update_question_draft('],
      ['a search_path changed', MIG, 'SET search_path', 'SET  search_path'],
      ['AI images allowed', MIG, "v_origin = 'AI_EXTERNAL'", "v_origin = 'NONE'"],
      ['a rollback body changed', ROLL, 'empty option text', 'empty option'],
    ]);
    return `${path.basename(MIG)}; ${n} controls`;
  });
  await test('I-07 our own address serves only question images', async () => {
    const n = await ruleRoute();
    const c = await controls(ruleRoute, [
      ['any name', MEDIA, 'const hash = questionImageFileHash(file);', 'const hash = questionImageFileHash(file) ?? file;'],
      ['a query string', MEDIA, '|| url.search ', ''],
      ['not immutable', MEDIA, 'max-age=31536000, immutable', 'max-age=60'],
      ['any bytes', MEDIA, '|| !isWebp(body)', ''],
      ['no edge copy', MEDIA, 'await deps.cache?.put(key, image()).catch(() => undefined);', ''],
      ['an outage reported as "not there"', MEDIA, '? 404 : 502);', '? 404 : 404);'],
    ]);
    return `${n} refusals; ${c} controls`;
  });
  await test('I-08 the shared QuestionImage', async () => {
    ruleComponent();
    return `${await controls(async (f) => ruleComponent(f), [
      ['the stored address is loaded', IMAGE, '<img ref={checkLoaded} src={url} alt={alt} loading', '<img ref={checkLoaded} src={src} alt={alt} loading'],
      ['any address is loaded', IMAGE, 'const url = questionImageSrc(src);', 'const url = questionImageSrc(src) ?? src;'],
      ['no white backing', IMAGE, 'border border-line bg-white", BOX[kind]', 'border border-line", BOX[kind]'],
      ['an early failure is not noticed', IMAGE, '<img ref={checkLoaded} ', '<img '],
      ['a helper that server pages cannot call', IMAGE, 'const BOX = {', 'export const figureAlt = () => "";\nconst BOX = {'],
      ['stretched', IMAGE, 'object-scale-down p-1.5', 'object-fill p-1.5'],
      ['the page jumps', IMAGE, 'figure: "aspect-[16/9] ', 'figure: "'],
    ])} controls`;
  });
  await test('I-09 every question screen uses it', async () => {
    const n = ruleScreens();
    const c = await controls(async (f) => ruleScreens(f), [
      ['player options without images', 'components/student/answer/option-list.tsx', '<QuestionImage key={o.imageUrl', '<span key={o.imageUrl'],
      ['the drill drops the option images', 'components/mistakes/mistake-drill-runner.tsx', 'imageUrl: opt.image_url', 'imageUrl: null'],
      ['player enlarge inside the option', 'components/student/answer/option-list.tsx', '        {/* next to the option, never inside it: enlarging a picture never chooses the option */}\n        <EnlargeImageButton src={o.imageUrl} alt={optionImageAlt(o.key)} className={a.zoom} />\n', ''],
      ['the Review panel without the figure', 'components/admin/questions/review-queue.tsx', '<QuestionImage key={imageUrl ?? "none"} src={imageUrl} alt={figureAlt(1)} />', ''],
      ['the Review panel without the option images', 'components/admin/questions/review-queue.tsx', '<QuestionImage key={o.imageUrl ?? "none"} src={o.imageUrl ?? null} alt={optionImageAlt(o.key)} kind="option" zoom />', ''],
      ['a raw <img> is back', 'components/practice/report-question-button.tsx', 'export function ReportQuestionButton', 'export const Extra = (question: { imageUrl: string }) => <img src={question.imageUrl} alt="" />;\nexport function ReportQuestionButton'],
      ['the image shrinks when chosen', 'components/assessment/question-options.tsx', 'hasImage && "pr-16 sm:pr-16",', ''],
      ['enlarge inside the radio button', 'components/assessment/question-options.tsx', '<EnlargeImageButton', '<span /><EnlargeImageButton'],
    ]);
    return `${n} screens + the Review panel; ${c} controls`;
  });
  await test('I-10 no answer data before submission', async () => {
    await ruleAnswers();
    return `${await controls(ruleAnswers, [
      ['the practice payload carries the row', 'lib/practice/engine.ts', '    imageUrl: questionImageSrc(primary.question_image_url),', '    imageUrl: questionImageSrc(primary.question_image_url),\n    ...(primary as object),'],
      ['the storage address is sent', 'lib/practice/engine.ts', 'imageUrl: questionImageSrc(primary.question_image_url),', 'imageUrl: primary.question_image_url ?? null,'],
      ['drill images carry more', 'services/mistakes/drill-payload.ts', '...(im.imageUrl ? { image_url: im.imageUrl } : {}),', '...im,'],
      ['the image read asks for the answer', 'lib/questions/versions-server.ts', 'question_options(option_key, option_image_url)")', 'question_options(option_key, option_image_url), question_answers(correct_option_key)")'],
    ])} controls`;
  });
  await test('I-11 editing keeps the images; texts and backlog', async () => {
    await ruleEdit();
    return `${await controls(ruleEdit, [
      ['the Bank editor drops option images', 'components/admin/admin-question-manager.tsx', 'if (o.imageUrl) formData.append(`opt${o.key}Img`, o.imageUrl);', ''],
      ['the Review editor drops the figure', 'components/admin/questions/review-queue.tsx', 'question_image_url: imageUrl', 'ignored: imageUrl'],
      ['an edit sends text only', 'services/question-factory/admin-question-factory.service.ts', '...toRpcContent(s),', 'options: s.options.map((o) => ({ key: o.key, text: o.text })),'],
      ['the old text is back', STUDIO, 'Only images uploaded here are accepted', 'Images are not accepted'],
    ])} controls`;
  });
  console.log(`\nBULK-IMPORT-IMAGES: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
