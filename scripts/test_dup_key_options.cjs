#!/usr/bin/env node
/**
 * DUP-KEY-OPTIONS (owner, 27 Dec 2026) — offline gate. No database, no network: the REAL modules run on fixtures.
 * The review drawer's "no duplicate" check (and Approve, one question or a passage set) blocked questions with the same short
 * wording but OTHER options ("Identify the misspelt word." about other words: "20 other questions with the same content").
 * Now the stored checksum (wording + figures, unchanged) only finds CANDIDATES; the import's own rule decides
 * (lib/questions/duplicate-rule.ts sameChecksumMatches → duplicateVerdict, the 175 rule): the same option set in any order +
 * the same right option = duplicate; the same options + another right option = conflict; other options = another question.
 *   DK-RULE   the shared rule: the misspelt-word negative control (20 others, 0 matches), reorder, whitespace / case,
 *             punctuation-only option differences (today's checksum: punctuation is a space — OPTION-SET-PUNCTUATION is a
 *             later DB lane), option pictures, answer conflict, unknown answer fails closed, each question once
 *   DK-PASS   passage questions: the checksum carries the passage (another passage = another checksum, never a candidate);
 *             the rule does not apply the passage twice
 *   DK-CHIP   "✓ No duplicate" / "✕ Duplicate found · N matches" with Bank links / "✕ Same question, different answer · N";
 *             the Approve refusal sentence; the six checks keep their order
 *   DK-SVC    the REAL service over a database double: computeChecks, Approve of one question (approvalRefusal) and of a
 *             passage set (loadPassageSet → blocking); the whole bank is searched; REJECTED / SUPERSEDED and the question
 *             itself are left out; a failed read fails closed
 *   DK-ONE    one shared function: the service and Gate 5 both decide with duplicate-rule.ts; no second copy; the old
 *             wording-only count is gone; Current Affairs Gate 5 does not use any of it
 *   N-*       negative controls: each weakened copy must fail its check
 * Usage: node scripts/test_dup_key_options.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const RULE = 'lib/questions/duplicate-rule.ts';
const CHECKS = 'lib/question-factory/auto-checks.ts';
const POLISH = 'components/admin/questions/review-polish.tsx';
const SERVICE = 'services/question-factory/admin-question-factory.service.ts';
const GATES = 'services/question-factory/question-validation.service.ts';
const PASSAGE = 'lib/questions/passage-set.ts';
const CA = 'services/current-affairs-validation.service.ts';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.stack ? e.stack : e).slice(0, 1800)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const NEXT_STUBS = {
  'server-only': {},
  'next/cache': { unstable_cache: (fn) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined },
  'next/headers': { cookies: async () => ({}), headers: async () => new Map() },
};
const JS = new Map();
function transpile(rel, src, file) {
  const key = `${rel}\n${src}`;
  if (!JS.has(key)) JS.set(key, ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText);
  return JS.get(key);
}
function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const js = transpile(rel, overrides[rel] ?? read(rel), file);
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
globalThis.fetch = async () => {
  throw new Error('network disabled in this gate');
};
globalThis.WebSocket ??= class {};

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SIX = ['correct_key_verified', 'explanation_correct', 'no_ambiguity', 'topic_correct', 'difficulty_sensible', 'provenance_verified'];
const ALL_SIX = Object.fromEntries(SIX.map((k) => [k, true]));
const PIC = (h) => `https://img.example.test/q/${h.repeat(64).slice(0, 64)}.webp`;

/** a question as the rule reads it: options A–D from a list of texts (or {text, pic}) and the right letter */
const q = (stem, texts, correctKey = 'A', extra = {}) => ({
  stem,
  options: texts.map((t, i) => ({ key: 'ABCD'[i], text: typeof t === 'string' ? t : t.text, option_image_url: typeof t === 'string' ? null : t.pic ?? null })),
  correctKey,
  ...extra,
});
const MIS = 'Identify the misspelt word.';
/** the owner's screenshot: one wording, 21 questions about 21 different word sets */
const WORDS = [
  ['Belligerent', 'Beligerent', 'Benevolent', 'Beneficial'],
  ['Disconsolate', 'Demogoguery', 'Diligent', 'Distinguish'],
  ['Accommodate', 'Acommodate', 'Achieve', 'Acquire'],
  ['Rhythm', 'Rythm', 'Rhyme', 'Rhetoric'],
  ['Conscientious', 'Consciencious', 'Conscious', 'Consensus'],
  ['Millennium', 'Millenium', 'Million', 'Milestone'],
  ['Embarrass', 'Embarass', 'Embargo', 'Embark'],
  ['Occurrence', 'Occurence', 'Occupy', 'Ocean'],
  ['Separate', 'Seperate', 'Sepulchre', 'Septic'],
  ['Definitely', 'Definately', 'Define', 'Deficit'],
  ['Mischievous', 'Mischievious', 'Miscellany', 'Misery'],
  ['Questionnaire', 'Questionaire', 'Question', 'Quest'],
  ['Liaison', 'Liason', 'Lion', 'Lineage'],
  ['Pharaoh', 'Pharoah', 'Pharmacy', 'Phase'],
  ['Threshold', 'Threshhold', 'Thrive', 'Throne'],
  ['Weird', 'Wierd', 'Wield', 'Wired'],
  ['Privilege', 'Priviledge', 'Private', 'Prior'],
  ['Recommend', 'Reccommend', 'Recover', 'Record'],
  ['Supersede', 'Supercede', 'Superb', 'Supreme'],
  ['Tyranny', 'Tyrany', 'Tyrant', 'Typical'],
  ['Vacuum', 'Vaccum', 'Vacant', 'Vague'],
];

// ------------------------------------------------------------------------------------------------- DK-RULE / DK-PASS
function ruleChecks(R) {
  const others = (list) => list.map((x, i) => ({ questionId: uid(100 + i), question: x }));
  // N.B. the misspelt-word NEGATIVE CONTROL: the same short wording, 20 other option sets → not one match
  const mine = q(MIS, WORDS[0], 'B');
  const m0 = R.sameChecksumMatches(mine, others(WORDS.slice(1).map((w) => q(MIS, w, 'B'))));
  same(m0, { duplicates: [], conflicts: [] }, 'misspelt word: the same wording with other options is another question');
  // the same option set in another order, the same right OPTION under another letter → duplicate
  const reordered = q(MIS, [WORDS[0][3], WORDS[0][1], WORDS[0][2], WORDS[0][0]], 'B');
  same(R.sameChecksumMatches(mine, others([reordered])).duplicates, [uid(100)], 'reordered options, same right option');
  // reordered so the right option sits under another letter
  const moved = q(MIS, [WORDS[0][1], WORDS[0][0], WORDS[0][2], WORDS[0][3]], 'A');
  same(R.sameChecksumMatches(mine, others([moved])).duplicates, [uid(100)], 'same right option under another letter');
  // whitespace and case only
  const spaced = q(MIS, ['  belligerent ', 'BELIGERENT', 'Benevolent\t', ' beneficial ']);
  spaced.correctKey = 'B';
  same(R.sameChecksumMatches(mine, others([spaced])).duplicates, [uid(100)], 'whitespace / case only');
  // punctuation-only differences: today's checksum turns punctuation into a space (175 unchanged; OPTION-SET-PUNCTUATION later)
  const punct = q(MIS, ['Belligerent.', '"Beligerent"', 'Benevolent!', 'Beneficial,'], 'B');
  same(R.sameChecksumMatches(mine, others([punct])).duplicates, [uid(100)], 'punctuation-only option differences = the 175 rule (a space)');
  // one option different → another question
  const oneOff = q(MIS, ['Belligerent', 'Beligerent', 'Benevolent', 'Bountiful'], 'B');
  same(R.sameChecksumMatches(mine, others([oneOff])), { duplicates: [], conflicts: [] }, 'three of four options the same');
  // the same options, another right option → conflict
  const otherKey = q(MIS, WORDS[0], 'C');
  same(R.sameChecksumMatches(mine, others([otherKey])), { duplicates: [], conflicts: [uid(100)] }, 'another right answer = conflict');
  // an unknown right answer on either side fails closed (exact)
  same(R.sameChecksumMatches(mine, others([q(MIS, WORDS[0], null)])).duplicates, [uid(100)], 'unknown answer (other side) = exact');
  same(R.sameChecksumMatches(q(MIS, WORDS[0], null), others([otherKey])).duplicates, [uid(100)], 'unknown answer (own side) = exact');
  // an option picture makes another option
  const picA = q('Which figure completes the series?', [{ text: '', pic: PIC('a') }, { text: '', pic: PIC('b') }, { text: '', pic: PIC('c') }, { text: '', pic: PIC('d') }]);
  const picB = q('Which figure completes the series?', [{ text: '', pic: PIC('a') }, { text: '', pic: PIC('b') }, { text: '', pic: PIC('c') }, { text: '', pic: PIC('e') }]);
  same(R.sameChecksumMatches(picA, others([picB])), { duplicates: [], conflicts: [] }, 'another option picture = another question');
  same(R.sameChecksumMatches(picA, others([picA])).duplicates, [uid(100)], 'the same pictures = duplicate');
  // each other question once; a duplicate version wins over a conflicting version of the same question
  const twice = [
    { questionId: uid(7), question: otherKey },
    { questionId: uid(7), question: reordered },
    { questionId: uid(8), question: reordered },
    { questionId: uid(8), question: moved },
  ];
  same(R.sameChecksumMatches(mine, twice), { duplicates: [uid(7), uid(8)], conflicts: [] }, 'each question once, exact wins');
  return '21-question misspelt-word set: 0 matches; reorder / letter / space / case / punctuation / pictures / conflict / fail-closed';
}

function passageChecks(R, P) {
  // the checksum carries the passage: the same "Blank 1" of two passages hashes another text → never a candidate
  const a = P.passageDuplicateText('Blank 1', 'The quick brown fox ___ over the dog.');
  const b = P.passageDuplicateText('Blank 1', 'A slow green turtle ___ under the log.');
  assert(R.checksumText(a) !== R.checksumText(b), 'two passages give two checksum texts');
  assert(R.checksumText(a) !== R.checksumText('Blank 1'), 'a set question and a single question give two checksum texts');
  // inside one checksum the rule does not apply the passage again (the database already did)
  const opts = ['jumps', 'jumped', 'jumping', 'jump'];
  const mine = q('Blank 1', opts, 'B', { passage: 'The quick brown fox ___ over the dog.' });
  const other = q('Blank 1', opts, 'B', { passage: 'the quick brown fox ___ over the dog' });
  same(R.sameChecksumMatches(mine, [{ questionId: uid(3), question: other }]).duplicates, [uid(3)], 'the same passage question = duplicate');
  same(R.sameChecksumMatches(mine, [{ questionId: uid(3), question: q('Blank 1', ['runs', 'ran', 'running', 'run'], 'B') }]).duplicates, [], 'other options inside a passage = another question');
  return 'another passage = another checksum; the 175 rule inside one passage';
}

// ------------------------------------------------------------------------------------------------- DK-CHIP
function chipChecks(C, Polish) {
  const ok = C.duplicateCheck({ duplicateCount: 0 });
  same([ok.label, ok.ok, ok.blocking], ['No duplicate', true, true], 'no duplicate');
  const d20 = C.duplicateCheck({ duplicateCount: 20, conflictCount: 2, matchIds: Array.from({ length: 20 }, (_, i) => uid(200 + i)) });
  same([d20.label, d20.chip, d20.ok, d20.blocking], ['Duplicate found', '20 matches', false, true], 'twenty duplicates');
  assert(/^Duplicate found · 20 matches: /.test(d20.reason) && /[.]$/.test(d20.reason), `refusal sentence: ${d20.reason}`);
  same(C.duplicateCheck({ duplicateCount: 1 }).chip, '1 match', 'one match');
  const con = C.duplicateCheck({ duplicateCount: 0, conflictCount: 3, matchIds: [uid(1), 'not-an-id'] });
  same([con.label, con.chip, con.ok, con.blocking, con.matchIds], ['Same question, different answer', '3', false, true, [uid(1)]], 'conflict (ids only)');
  assert(/^Same question, different answer · 3: /.test(con.reason), `conflict sentence: ${con.reason}`);
  // the six checks keep their order; a good question passes them all
  const good = { correctKey: 'A', optionKeys: ['A', 'B', 'C', 'D'], explanationMd: 'x'.repeat(40), topicId: 't', topicName: 'T', difficulty: 'easy', language: 'en', hasOtherLanguage: true, duplicateCount: 0 };
  const all = C.computeAutoChecks(good);
  same(all.map((c) => c.id), ['answer_key', 'explanation', 'topic_mapped', 'hindi_linked', 'no_duplicate', 'difficulty_set'], 'order');
  same(C.blockingFailures(all), [], 'a good question passes');
  same(C.blockingFailures(C.computeAutoChecks({ ...good, duplicateCount: 0, conflictCount: 1 })).map((c) => c.id), ['no_duplicate'], 'a conflict blocks');
  // the chip as the drawer renders it
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const html = (checks) => renderToStaticMarkup(React.createElement(Polish.AutoCheckChips, { checks })).replace(/<[^>]+>/g, '|');
  const text = (checks) => html(checks).split('|').filter(Boolean).join('');
  assert(text([ok]).startsWith('✓No duplicate'), `ok chip: ${text([ok])}`);
  assert(text([d20]).startsWith('✕Duplicate found· 20 matches'), `duplicate chip: ${text([d20])}`);
  assert(text([con]).startsWith('✕Same question, different answer· 3'), `conflict chip: ${text([con])}`);
  const raw = renderToStaticMarkup(React.createElement(Polish.AutoCheckChips, { checks: [d20] }));
  const links = [...raw.matchAll(/href="\/admin\/questions\?question=([0-9a-f-]{36})"/g)].map((m) => m[1]);
  same(links, Array.from({ length: Polish.MATCH_LINKS_MAX }, (_, i) => uid(200 + i)), 'Bank links (the first ones)');
  assert(raw.includes(`+${20 - Polish.MATCH_LINKS_MAX} more`) && /target="_blank"/.test(raw) && /rel="noopener noreferrer"/.test(raw), 'more + new tab');
  assert(!/No duplicate found/.test(raw + html([ok]) + html([con])), 'the old contradictory label is gone');
  same([...renderToStaticMarkup(React.createElement(Polish.AutoCheckChips, { checks: [ok] })).matchAll(/data-duplicate-link/g)].length, 0, 'no links when passed');
  return '✓ No duplicate / ✕ Duplicate found · 20 matches (5 Bank links + 15 more) / ✕ Same question, different answer · 3';
}

// ------------------------------------------------------------------------------------------------- DK-SVC
/** a PostgREST-like double over question_versions (eq / neq / not in / order / range / count head / maybeSingle) */
function makeDb(rows, { failRead = false, passage = null } = {}) {
  const calls = [];
  const from = (table) => {
    const f = [];
    let head = false;
    let range = null;
    let ord = null;
    const b = {};
    b.select = (_cols, opts) => ((head = !!(opts && opts.head)), b);
    b.eq = (c, v) => (f.push((r) => r[c] === v), calls.push([table, 'eq', c, v]), b);
    b.neq = (c, v) => (f.push((r) => r[c] !== v), calls.push([table, 'neq', c, v]), b);
    b.not = (c, op, v) => {
      const list = String(v).replace(/^\(|\)$/g, '').split(',');
      if (op === 'in') f.push((r) => !list.includes(r[c]));
      calls.push([table, 'not', c, op, v]);
      return b;
    };
    b.order = (c) => ((ord = c), b);
    b.range = (a, z) => ((range = [a, z]), calls.push([table, 'range', a, z]), b);
    const answer = () => {
      if (failRead && table === 'question_versions' && !head && range) return { data: null, error: { message: 'boom' } };
      const src = table === 'passage_versions' ? (passage ? [passage] : []) : table === 'question_versions' ? rows : [];
      let out = src.filter((r) => f.every((p) => p(r)));
      if (ord) out = [...out].sort((x, y) => (String(x[ord]) < String(y[ord]) ? -1 : String(x[ord]) > String(y[ord]) ? 1 : 0));
      const count = out.length;
      if (range) out = out.slice(range[0], range[1] + 1);
      return { data: head ? null : out, error: null, count };
    };
    b.maybeSingle = async () => {
      const a = answer();
      return { data: a.data ? a.data[0] ?? null : null, error: a.error };
    };
    b.then = (ok, ko) => Promise.resolve(answer()).then(ok, ko);
    return b;
  };
  return { from, calls, rpc: async () => ({ data: null, error: { message: 'no rpc in this gate' } }) };
}

const CK_MIS = 'ck-misspelt';
/** a stored version row with its options and answer (the embed shape of the service's select) */
const row = (id, questionId, texts, key, { status = 'IN_REVIEW', ck = CK_MIS, language = 'en', passageVersionId = null, position = null } = {}) => ({
  id,
  question_id: questionId,
  lifecycle_status: status,
  content_checksum: ck,
  language,
  passage_version_id: passageVersionId,
  passage_position: position,
  question_options: texts.map((t, i) => ({ option_key: 'ABCD'[i], option_text: t, option_image_url: null })),
  question_answers: [{ correct_option_key: key }],
});
const detailOf = (r, stem = MIS) => ({
  versionId: r.id,
  questionId: r.question_id,
  lifecycleStatus: r.lifecycle_status,
  language: 'en',
  topicId: 't1',
  topicName: 'Spelling',
  difficulty: 'easy',
  stem,
  imageUrl: null,
  options: r.question_options.map((o) => ({ key: o.option_key, text: o.option_text, imageUrl: null })),
  correctKey: r.question_answers[0].correct_option_key,
  explanationMd: 'Belligerent is spelt with a double l.',
});

function makeService(rows, opts = {}, overrides = {}) {
  const db = makeDb(rows, opts);
  const server = { createAdminServerSupabaseClient: () => db, createServerSupabaseClient: async () => db, createPublicServerSupabaseClient: () => db };
  const S = loader({ ...NEXT_STUBS, '@/lib/supabase/server': server, '@/lib/admin/studio-settings': { getAdminStudioSettings: async () => ({ requireSecondReviewer: false, bilingualExamIds: [] }) } }, overrides)(SERVICE).AdminQuestionFactoryService;
  S.bilingualRequired = async () => false;
  S.isLanguageSubject = async () => true; // a language subject: no other-language check, so only the duplicate check can fail
  S.loadVersionDetail = async (_ctx, id) => {
    const r = rows.find((x) => x.id === id);
    return r ? detailOf(r) : null;
  };
  const ctx = { supabase: db, userId: 'admin-1', userEmail: 'admin@courage-library.test', role: 'admin' };
  return { S, db, ctx };
}

/** the owner's bank: 21 misspelt-word questions with 21 option sets, plus copies that ARE duplicates / conflicts */
function bank() {
  const rows = WORDS.map((w, i) => row(uid(i + 1), uid(1000 + i + 1), w, 'B'));
  return rows;
}

async function serviceChecks(overrides = {}) {
  // 1. the owner's case: 21 questions, one wording, 21 option sets → every one passes (was "20 other questions …")
  {
    const rows = bank();
    const { S, ctx } = makeService(rows, {}, overrides);
    for (const r of rows) {
      const c = (await S.computeChecks(ctx, detailOf(r))).find((x) => x.id === 'no_duplicate');
      assert(c && c.ok && c.label === 'No duplicate', `misspelt word ${r.id}: ${JSON.stringify(c)}`);
      same(await S.approvalRefusal(ctx, r.id, ALL_SIX), null, `Approve of ${r.id}`);
    }
  }
  // 2. a real copy (reordered), a conflicting copy, a rejected and a superseded copy, and the question's own other version
  const rows = bank();
  const base = rows[0];
  rows.push(row(uid(50), uid(2000), ['Beneficial', 'Benevolent', 'Beligerent', 'Belligerent'], 'C')); // same right option, other letter
  rows.push(row(uid(51), uid(2001), WORDS[0], 'A')); // conflict
  rows.push(row(uid(52), uid(2002), WORDS[0], 'B', { status: 'REJECTED' }));
  rows.push(row(uid(53), uid(2003), WORDS[0], 'B', { status: 'SUPERSEDED' }));
  rows.push(row(uid(54), base.question_id, WORDS[0], 'B', { status: 'PUBLISHED' })); // its own earlier version
  rows.push(row(uid(55), uid(2004), WORDS[0], 'B', { status: 'PUBLISHED', ck: 'ck-other-wording' }));
  {
    const { S, ctx, db } = makeService(rows, {}, overrides);
    const c = (await S.computeChecks(ctx, detailOf(base))).find((x) => x.id === 'no_duplicate');
    same([c.ok, c.label, c.chip, c.matchIds], [false, 'Duplicate found', '1 match', [uid(2000)]], 'one real duplicate (the conflict and the left-out rows are not counted)');
    const refusal = await S.approvalRefusal(ctx, base.id, ALL_SIX);
    assert(refusal && refusal.errorCode === 'QF_AUTO_CHECK_FAILED' && /Duplicate found · 1 match/.test(refusal.error), `Approve refused: ${JSON.stringify(refusal)}`);
    // the whole bank: no topic filter on the candidate read; the question itself and REJECTED / SUPERSEDED are left out
    const qv = db.calls.filter((x) => x[0] === 'question_versions');
    assert(!qv.some((x) => x[2] === 'topic_id' || x[2] === 'canonical_topic_id'), 'no topic filter: the whole bank');
    assert(qv.some((x) => x[1] === 'neq' && x[2] === 'question_id' && x[3] === base.question_id), 'the question itself is left out');
    assert(qv.some((x) => x[1] === 'not' && x[2] === 'lifecycle_status' && x[4] === '(REJECTED,SUPERSEDED)'), 'REJECTED / SUPERSEDED left out');
    assert(qv.some((x) => x[1] === 'range'), 'paged read (ROW-LIMIT)');
  }
  {
    const only = rows.filter((r) => r.id !== uid(50));
    const { S, ctx } = makeService(only, {}, overrides);
    const c = (await S.computeChecks(ctx, detailOf(base))).find((x) => x.id === 'no_duplicate');
    same([c.ok, c.label, c.chip, c.matchIds], [false, 'Same question, different answer', '1', [uid(2001)]], 'conflict only');
    const refusal = await S.approvalRefusal(ctx, base.id, ALL_SIX);
    assert(refusal && /Same question, different answer · 1/.test(refusal.error), `Approve refused on a conflict: ${JSON.stringify(refusal)}`);
  }
  // 3. fail closed: the candidate read fails → the check cannot pass (LOOKUP_FAILED)
  {
    const { S, ctx } = makeService(rows, { failRead: true }, overrides);
    let threw = null;
    try {
      await S.computeChecks(ctx, detailOf(base));
    } catch (e) {
      threw = e;
    }
    assert(threw && /Duplicate check/.test(String(threw.message)), `a failed read must throw: ${threw}`);
  }
  // 4. a passage set: Approve set reads loadPassageSet → blocking, through the same computeChecks
  {
    const pv = uid(900);
    const set = [
      row(uid(61), uid(3001), ['jumps', 'jumped', 'jumping', 'jump'], 'B', { ck: 'ck-p1', passageVersionId: pv, position: 1 }),
      row(uid(62), uid(3002), ['quick', 'quickly', 'quicker', 'quickest'], 'A', { ck: 'ck-p2', passageVersionId: pv, position: 2 }),
    ];
    const passage = { id: pv, passage_id: uid(901), version_number: 1, lifecycle_status: 'IN_REVIEW', is_current: false, language: 'en', source_key: 'P1', title: null, passage_text: 'The quick brown fox ___ over the dog.', question_count: 2, review_notes: null, reviewed_by: null, pyq_exam_name: null, pyq_year: null, pyq_shift: null, pyq_exam_date: null, passages: { kind: 'CLOZE' } };
    // the same "Blank" wording with other options in the bank (same checksum): not a duplicate
    const sameWording = row(uid(63), uid(3003), ['runs', 'ran', 'running', 'run'], 'B', { ck: 'ck-p1', status: 'PUBLISHED' });
    const a = makeService([...set, sameWording], { passage }, overrides);
    const setA = await a.S.loadPassageSet(a.ctx, pv);
    same(setA.blocking, [], 'a set whose question shares only its wording passes');
    // a real copy of question 2 (same options, any order, same right option) blocks the set
    const copy = row(uid(64), uid(3004), ['quickest', 'quick', 'quicker', 'quickly'], 'B', { ck: 'ck-p2', status: 'PUBLISHED' });
    const b = makeService([...set, sameWording, copy], { passage }, overrides);
    const setB = await b.S.loadPassageSet(b.ctx, pv);
    assert(setB.blocking.length === 1 && /^Question 2: Duplicate found · 1 match/.test(setB.blocking[0]), `set blocking: ${JSON.stringify(setB.blocking)}`);
  }
  return '21 misspelt-word questions approve; copy / conflict / rejected / superseded / own version; fail closed; passage set';
}

// ------------------------------------------------------------------------------------------------- DK-ONE
function oneFunction(overrides = {}) {
  const src = (rel) => code(overrides[rel] ?? read(rel));
  const svc = src(SERVICE);
  const rule = src(RULE);
  const gates = src(GATES);
  assert(/import \{[^}]*\bsameChecksumMatches\b[^}]*\} from '@\/lib\/questions\/duplicate-rule';/.test(svc), 'the service imports the shared rule');
  assert(/return sameChecksumMatches\(/.test(svc), 'the service decides with sameChecksumMatches');
  assert(!/duplicateVerdict|questionIdentity|optionOverlap|checksumText/.test(svc), 'no second copy of the rule in the service');
  assert(!/count: 'exact', head: true \}\)\.eq\('content_checksum'/.test(svc), 'the old wording-only count is gone');
  // both Approve paths read computeChecks (one question: approvalRefusal; a passage set: loadPassageSet)
  assert(/const failed = blockingFailures\(await this\.computeChecks\(ctx, detail\)\);/.test(svc), 'one question Approve');
  assert(/for \(const c of blockingFailures\(await this\.computeChecks\(ctx, detail\)\)\) blocking\.push/.test(svc), 'passage set Approve');
  // the shared rule: sameChecksumMatches IS questionIdentity + duplicateVerdict(…, true)
  const fn = rule.slice(rule.indexOf('export function sameChecksumMatches'), rule.indexOf('export function questionPreview'));
  assert(/questionIdentity\(/.test(fn) && /duplicateVerdict\(a, questionIdentity\(\{ \.\.\.o\.question, passage: null \}\), true\)/.test(fn), 'sameChecksumMatches = questionIdentity + duplicateVerdict');
  assert((rule.match(/export function duplicateVerdict\(/g) || []).length === 1, 'one duplicateVerdict');
  // Gate 5 of the importer decides with the same module
  assert(/from "@\/lib\/questions\/duplicate-rule"|from '@\/lib\/questions\/duplicate-rule'/.test(gates) && /duplicateVerdict\(/.test(gates), 'Gate 5 reads the same rule');
  // Current Affairs Gate 5 is its own code: none of this
  const ca = src(CA);
  assert(!/duplicate-rule|auto-checks|sameChecksumMatches|fn_question_stem_checksum/.test(ca), 'Current Affairs Gate 5 does not use the question rule');
  assert(/gateId: 'GATE_5_ANTI_DUPLICATE',\s*gateName: 'Anti-Duplicate Content Hash'/.test(ca), 'Current Affairs Gate 5 is still there');
  return 'service + Gate 5 → lib/questions/duplicate-rule.ts; Current Affairs Gate 5 apart';
}

// ------------------------------------------------------------------------------------------------- negative controls
async function controls(list) {
  for (const [label, rel, from, to, run] of list) {
    const orig = read(rel);
    assert(orig.includes(from), `control source missing (${label}): ${from.slice(0, 80)}`);
    const overrides = { [rel]: orig.replace(from, to) };
    let threw = false;
    try {
      await run(overrides);
    } catch {
      threw = true;
    }
    assert(threw, `negative control did not fire: ${label}`);
  }
  return `${list.length}/${list.length} broken copies caught`;
}
const withRule = (overrides) => ruleChecks(loader({}, overrides)(RULE));
const withPassage = (overrides) => passageChecks(loader({}, overrides)(RULE), loader({}, overrides)(PASSAGE));
const withChip = (overrides) => chipChecks(loader({}, overrides)(CHECKS), loader({}, overrides)(POLISH));

(async () => {
  console.log('DUP-KEY-OPTIONS — the review duplicate check decides with the shared 175 rule');
  const R = loader()(RULE);
  await test('DK-RULE shared rule: options decide, wording alone never does', () => ruleChecks(R));
  await test('DK-PASS passage questions: the checksum carries the passage', () => passageChecks(R, loader()(PASSAGE)));
  await test('DK-CHIP chip copy, Bank links, refusal sentence, check order', () => chipChecks(loader()(CHECKS), loader()(POLISH)));
  await test('DK-SVC the real service: checks, Approve (one question + passage set), fail closed', () => serviceChecks());
  await test('DK-ONE one shared function; Current Affairs Gate 5 apart', () => oneFunction());
  await test('N-RULE negative controls on the shared rule', () =>
    controls([
      ['options not sorted', RULE, 'options: opts.map((o) => o.id).sort(),', 'options: opts.map((o) => o.id),', withRule],
      ['conflict counted as duplicate', RULE, 'if (v?.kind === "exact") duplicates.add(o.questionId);', 'if (v?.kind === "exact" || v?.kind === "conflict") duplicates.add(o.questionId);', withRule],
      ['look-alikes counted', RULE, 'else if (v?.kind === "conflict") conflicts.add(o.questionId);', 'else if (v) conflicts.add(o.questionId);', withRule],
      ['exact does not win', RULE, 'duplicates.forEach((id) => conflicts.delete(id));', '', withRule],
      ['passage applied twice', RULE, 'const a = questionIdentity({ ...mine, passage: null });', 'const a = questionIdentity(mine);', withPassage],
      ['case counts', RULE, '.normalize("NFKC")\n    .toLowerCase()', '.normalize("NFKC")', withRule],
    ])
  );
  await test('N-CHIP negative controls on the chip', () =>
    controls([
      ['old label', CHECKS, 'return { id: "no_duplicate", label: "No duplicate", ok: true', 'return { id: "no_duplicate", label: "No duplicate found", ok: true', withChip],
      ['no Bank links', POLISH, '{!c.ok && c.matchIds && c.matchIds.length > 0 && <MatchLinks ids={c.matchIds} />}', '', withChip],
      ['conflict does not block', CHECKS, 'label: "Same question, different answer", ok: false, blocking: true', 'label: "Same question, different answer", ok: false, blocking: false', withChip],
      ['chip shows the sentence', POLISH, '· {c.chip ?? c.reason}', '· {c.reason}', withChip],
    ])
  );
  await test('N-SVC negative controls on the service', () =>
    controls([
      ['wording-only count (the bug)', SERVICE, 'const duplicateCount = matches.duplicates.length;', 'const duplicateCount = matches.duplicates.length + matches.conflicts.length + (await ctx.supabase.from(\'question_versions\').select(\'id\', { count: \'exact\', head: true }).eq(\'content_checksum\', own.data?.content_checksum ?? \'\').neq(\'question_id\', detail.questionId)).count;', (o) => serviceChecks(o)],
      ['rejected rows counted', SERVICE, ".not('lifecycle_status', 'in', '(REJECTED,SUPERSEDED)')\n          .order('id')", ".order('id')", (o) => serviceChecks(o)],
      ['own question counted', SERVICE, ".neq('question_id', detail.questionId)\n          .not(", '.not(', (o) => serviceChecks(o)],
      ['a failed read passes', SERVICE, "throw new QuestionFactoryError('LOOKUP_FAILED', err instanceof Error ? err.message : 'Duplicate check failed.');", 'return { duplicates: [], conflicts: [] };', (o) => serviceChecks(o)],
      ['second copy of the rule', SERVICE, 'return sameChecksumMatches(', 'return ((a, b) => sameChecksumMatches(a, b))(', (o) => oneFunction(o)],
    ])
  );
  console.log(`\nDUP-KEY-OPTIONS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
