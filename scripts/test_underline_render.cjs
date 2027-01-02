/**
 * UNDERLINE-RENDER — the [[u]]word[[/u]] marks are a real underline wherever a question, an option or an explanation is shown.
 * OFFLINE: no database, no network. The REAL components are rendered on the server with made-up questions; only links,
 * server actions and services are stand-ins.
 *
 *   U-01 the one renderer: pairs, several pairs, new lines; a mark without its pair and marks inside marks stay as typed;
 *        a text the server shortened never shows a broken mark; the text-only form for tooltips and screen readers
 *   U-02 every student screen: the question, the options and the explanation are underlined, no raw mark is left
 *   U-03 an unclosed [[u]] is plain text on every student screen, and nothing else is underlined
 *   U-04 <script>, <img onerror> and friends stay text on every student screen, also between the marks
 *   U-05 the result page (the fixture's own data): the open question (UI-3: one question at a time, every one shows its marks)
 *   U-06 the mock console, Daily 10Q, live tests and battles all use the two shared parts (question + options)
 *   U-07 admin views: the source shows no question text without the renderer; shortened previews say so; tooltips are clean
 *   U-08 the whole app: no other screen shows a question's text raw (a new screen fails here until it uses the renderer)
 *   U-09 text only: no HTML is written; the renderer reads nothing and sends nothing; stored data and checks are not touched
 *
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_underline_render.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
process.env.EXAM_UX_FIXTURE = '1';
delete process.env.APP_ENV;
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const UNDER = 'components/questions/underline-text.tsx';
const Q = 'components/assessment/question-renderer.tsx';
const O = 'components/assessment/question-options.tsx';
// UI-3 (owner D5/D6, 1 Jan 2027): the mock review (CARD) and the server result page (RESULT); practice, the drill and the
// review all show a question through the ONE shared answer player (STEM · OPTS · FEEDBACK)
const CARD = 'components/assessment/result-review.tsx';
const RESULT = 'components/assessment/result-view.tsx';
const STEM = 'components/student/answer/question-stem.tsx';
const OPTS = 'components/student/answer/option-list.tsx'; // the option rows (answer-options.tsx only adds the marks)
const FEEDBACK = 'components/student/answer/answer-feedback.tsx';
const LIVE = 'components/live-test/live-test-result-client.tsx';
const PRACTICE = 'components/practice/practice-runner.tsx';
const VAULT = 'components/mistakes/mistake-card.tsx';
const HEALTH = 'components/mistakes/mistake-revision-health.tsx';
const DETAIL = 'app/(site)/mistakes/[id]/page.tsx';
const DRILL = 'components/mistakes/mistake-drill-runner.tsx';
const DRILLED = 'components/mistakes/mistake-drill-result.tsx';
const CORRECTED = 'components/questions/corrected-version.tsx';
const LANDING = 'components/landing-v1/try-question.tsx';
const LESSON = 'components/learning/question-reference.tsx';
const PREVIEW = 'components/ui/domain/question-renderer.tsx';
const RESULT_FX = 'app/(result-fixture)/dev/result-fixture/page.fixture.tsx';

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

// ---------------------------------------------------------------------------------------------------------- the loader
/** parts of a screen that a click opens, opened from the start (a setup of the test, never a control) */
const OPENED = {
  [LIVE]: [['"solutions">("scorecard")', '"solutions">("solutions")']],
  [LANDING]: [['useState<string | null>(null)', 'useState<string | null>("B")']],
  [LESSON]: [['useState(false)', 'useState(true)']],
  [PRACTICE]: [['useState<Record<string, Checked>>({})', 'useState<Record<string, Checked>>((globalThis as any).__checked ?? {})']],
};
const link = ({ children, href, prefetch, replace, scroll, ...p }) => React.createElement('a', { href: typeof href === 'string' ? href : '#', ...p }, children);
const anyFn = new Proxy({}, { get: (_, k) => (k === '__esModule' ? true : async () => ({ ok: false })) });
const nothing = () => null;
const BASE_STUBS = {
  'server-only': {},
  'next/link': { __esModule: true, default: link },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {}, replace() {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/', notFound: () => { throw new Error('notFound'); } },
  '@/components/nav/student-shell': { StudentShell: ({ children }) => children },
  '@/components/footer/student-footer': { StudentFooter: nothing },
};
/** the compiled form of each unchanged source (compiling again for every control would take a minute) */
const COMPILED = new Map();
function loader(overrides = {}, stubs = {}) {
  const all = { ...BASE_STUBS, ...stubs };
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const own = overrides[rel] === undefined && COMPILED.get(rel);
    let src = own ? '' : overrides[rel] ?? read(rel);
    for (const [a, b] of own ? [] : OPENED[rel] ?? []) {
      assert(src.split(a).length === 2, `setup: ${rel} no longer has ${a}`);
      src = src.replace(a, () => b);
    }
    const js = own || ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    if (overrides[rel] === undefined) COMPILED.set(rel, js);
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(all, id)) return all[id];
      if (id.endsWith('.css')) return {};
      if (/\/actions$/.test(id) || id.startsWith('@/services/')) return anyFn;
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t === null) return require(id);
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`, `${t}/index.tsx`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return load(cand);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}
/** each control: [what, file, from, to] — the rule on the changed source must fail, and fail on its own check */
async function controls(rule, list) {
  for (const [what, file, from, to] of list) {
    const src = read(file);
    if (src.split(from).length < 2) throw new Error(`control setup "${what}": text not in ${file}`);
    const changed = src.replace(from, () => to);
    const bad = ts.transpileModule(changed, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).diagnostics;
    if (bad.length) throw new Error(`control setup "${what}": the changed source has a syntax error`);
    let threw = null;
    try {
      await rule({ [file]: changed });
    } catch (e) {
      threw = e;
    }
    assert(threw, `negative control did not fire: ${what}`);
    assert(!(threw instanceof ReferenceError || threw instanceof SyntaxError || threw instanceof TypeError), `control "${what}" only broke the source: ${threw.message}`);
  }
  return list.length;
}

// ------------------------------------------------------------------------------------------------- the student screens
const html = (el) => renderToStaticMarkup(el);
const el = React.createElement;
const keys = ['A', 'B', 'C', 'D'];
/** one question as each screen gets it; `x` = { q, o, e }: question, option B, explanation */
const opts = (x) => keys.map((key) => ({ key, text: key === 'B' ? x.o : `Plain ${key}`, imageUrl: null }));
const rawOpts = (x) => keys.map((k) => ({ id: `o-${k}`, option_key: k, option_text: k === 'B' ? x.o : `Plain ${k}`, content_text: null, image_url: null }));
const COPY = { exam: 'SSC CGL', subjects: {}, optionsLabel: 'Options', correct: 'Correct', yourAnswer: 'Your answer', right: 'Right', wrong: 'Wrong', explanation: 'Explanation', learn: 'Learn', next: 'Next' };
const SUMMARY = { total_questions: 1, correct_count: 0, accuracy_pct: 0, mastered_count: 0, revisiting_count: 0, unresolved_count: 1, coins_awarded: 0 };
const correctionOf = (x) => ({ questionText: x.q, imageUrl: null, options: opts(x).map((o) => ({ id: o.key, ...o })), correctOptionKey: 'B', explanation: x.e });
const reviewOf = (x) => ({ questionText: x.q, options: opts(x), explanation: x.e, questionOrder: 1, selectedOption: 'A', correctOption: 'B', isCorrect: false, marks: 2, marksAwarded: -0.5, sectionName: 'English' });

/** name → [file, what it must show (q question, o option, e explanation), render] */
const SCREENS = {
  'exam question': [Q, 'q', (L, x) => html(el(L(Q).QuestionRenderer, { questionNumber: 1, questionText: x.q, marks: 2, negativeMark: 0.5 }))],
  'exam options': [O, 'o', (L, x) => html(el(L(O).QuestionOptions, { options: opts(x), selectedOption: null, onSelectOption: nothing }))],
  'result card': [CARD, 'qoe', (L, x) => html(el(L(CARD).ResultReview, { questions: [{ ...reviewOf(x), mockQuestionId: 'm1', questionId: 'q1', questionVersionId: 'v1', questionImageUrl: null, topicName: null, isMarked: false, correction: null }], passages: {}, memoryLockEnabled: false, initialFilter: 'all', initialQ: 1 }))],
  'live test result': [LIVE, 'qoe', (L, x) =>
    html(
      el(L(LIVE).LiveTestResultClient, {
        data: {
          isPublished: true,
          event: { id: 'e1', title: 'Live test', startTime: '2026-12-01T10:00:00Z', endTime: '2026-12-01T11:00:00Z' },
          scorecard: { totalScore: 10, maxScore: 20, rank: 1, totalCandidates: 2, percentile: 50, accuracyPercentage: 50, correctCount: 0, incorrectCount: 1, unansweredCount: 0, unattemptedCount: 0, attemptedCount: 1, timeSpentSeconds: 60, totalTimeSpentSeconds: 60, sections: [], sectionBreakdown: [] },
          reviewQuestions: [{ id: 'q1', mockQuestionId: 'q1', ...reviewOf(x) }],
          securityWatermark: { candidateId: 'c', maskedId: 'CL', attemptIdShort: 'A', examTitle: 'SSC CGL', timestamp: 'now' },
        },
        leaderboard: { entries: [], total: 0, snapshot: null, currentUserEntry: null },
        currentUserId: 'u1',
      }),
    )],
  practice: [PRACTICE, 'qoe', (L, x) => {
    globalThis.__checked = { q1: { ok: true, isCorrect: false, correctKey: 'B', explanation: x.e, savedToMistakes: false } };
    try {
      const q = { questionId: 'q1', versionId: 'v1', text: x.q, imageUrl: null, options: opts(x), language: 'en', alternates: [], topicId: null };
      return html(el(L(PRACTICE).PracticeRunner, { setId: 's', mode: 'topic', title: 'Practice', questions: [q], topicNames: {}, articles: {}, againHref: '/', nextTopicHref: null, chooseHref: '/' }));
    } finally {
      delete globalThis.__checked;
    }
  }],
  'mistake card': [VAULT, 'q', (L, x) => html(el(L(VAULT).MistakeCard, { mistake: { vaultId: 'm1', questionId: 'q1', questionText: x.q, topicName: null, subjectName: null, lifecycleStatus: 'UNRESOLVED', totalMistakesCount: 1, consecutiveCorrect: 0, lastMistakeAt: null } }))],
  'revise today': [HEALTH, 'q', (L, x) => html(el(L(HEALTH).MistakeRevisionToday, { intelligence: { totalMistakes: 1, dueForRevisionCount: 1, highPriorityCount: 0, nextBestRevisions: [{ vaultId: 'm1', questionText: x.q, dueLabel: 'Due for Revision' }] } }))],
  'mistake detail': [DETAIL, 'qoe', async (L, x, over) => {
    const mistake = { vaultId: 'm1', questionId: 'q1', questionVersionId: 'v1', questionText: x.q, questionImageUrl: null, options: opts(x), correctOptionKey: 'B', explanation: x.e, correction: null, occurrences: [], lifecycleStatus: 'UNRESOLVED', totalMistakesCount: 1, consecutiveCorrect: 0, cognitiveDescription: 'd', remediationGuidance: 'g' };
    const load = loader(over, {
      // PAGE-AUTH-REDIRECTS: the page checks the session first; this is the owner of the mistake, signed in
      '@/lib/auth/session': { getServerSession: async () => ({ state: 'user', user: { id: 'student' } }) },
      '@/services/mistake.service': { MistakeService: { getMistakeDetail: async () => mistake } },
      '@/services/bookmark.service': { BookmarkService: { isQuestionBookmarked: async () => false } },
      '@/components/mistakes/mistake-note-editor': { MistakeNoteEditor: nothing },
      '@/components/mistakes/mistake-learning-section': { MistakeLearningSection: nothing },
    });
    return html(await load(DETAIL).default({ params: Promise.resolve({ id: 'm1' }) }));
  }],
  'mistake drill': [DRILL, 'qo', (L, x) => html(el(L(DRILL).MistakeDrillRunner, { drillId: 'd1', initialQuestions: [{ question_id: 'q1', question_text: x.q, image_url: null, options: rawOpts(x) }] }))],
  'drill result': [DRILLED, 'qoe', (L, x) => html(el(L(DRILLED).MistakeDrillResult, { result: { summary: SUMMARY, evaluations: [{ question_id: 'q1', question_text: x.q, options: rawOpts(x), selected_option_key: 'A', correct_option_key: 'B', is_correct: false, explanation: x.e, new_status: 'UNRESOLVED' }] } }))],
  'corrected question': [CORRECTED, 'qoe', (L, x) => html(el(L(CORRECTED).CorrectedVersion, { correction: correctionOf(x) }))],
  'landing sample': [LANDING, 'qoe', (L, x) => html(el(L(LANDING).TryQuestion, { items: [{ id: 'q1', text: x.q, options: opts(x), correct: 'B', explanation: x.e, topic: { name: 'Synonyms', learnHref: '/learn' }, subject: 'english' }], t: COPY }))],
  'lesson question': [LESSON, 'qoe', (L, x) => html(el(L(LESSON).QuestionReference, { questionVersionId: 'v1', resolvedQuestion: { questionText: x.q, options: opts(x).map((o, i) => ({ id: o.key, optionIndex: i, optionText: o.text })), correctOptionId: 'B', explanation: x.e } }))],
  'preview as student': [PREVIEW, 'qo', (L, x) => html(el(L(PREVIEW).QuestionRenderer, { questionNumber: 1, questionText: x.q, options: opts(x), selectedOption: null, correctOption: 'B', mode: 'review' }))],
  'preview as student (test)': [PREVIEW, 'qo', (L, x) => html(el(L(PREVIEW).QuestionRenderer, { questionNumber: 1, questionText: x.q, options: opts(x), selectedOption: 'A' }))],
};
async function screens(over, x, check) {
  const L = loader(over);
  for (const [name, [file, shows, render]] of Object.entries(SCREENS)) check(name, shows, await render(L, x, over), file);
  return Object.keys(SCREENS).length;
}
const underlined = (h) => [...h.matchAll(/<u\b[^>]*>([\s\S]*?)<\/u>/g)].map((m) => m[1]);

// ---------------------------------------------------------------------------------------------------------------- U-01
function ruleRenderer(over = {}) {
  const R = loader(over)(UNDER);
  const parts = (t, o) => R.underlineParts(t, o).map((p) => (p.u ? `<${p.text}>` : p.text)).join('|');
  same(parts('a [[u]]b[[/u]] c'), 'a |<b>| c', 'one pair');
  same(parts('[[u]]a[[/u]][[u]]b[[/u]]'), '<a>|<b>', 'two pairs');
  same(parts('x\n[[u]]a\nb[[/u]]'), 'x\n|<a\nb>', 'new lines');
  same(parts('परीक्षा [[u]]शब्द[[/u]]'), 'परीक्षा |<शब्द>', 'Hindi');
  same(parts('plain'), 'plain', 'no marks');
  same(parts(''), '', 'empty');
  same(parts('a [[u]]b'), 'a [[u]]b', 'not closed');
  same(parts('a [[/u]]b'), 'a [[/u]]b', 'not opened');
  same(parts('[[u]]a [[u]]b[[/u]] c[[/u]] d'), '[[u]]a [[u]]b[[/u]] c[[/u]] d', 'marks inside marks');
  same(parts('[[u]]a [[u]]b[[/u]] c[[/u]] [[u]]d[[/u]]'), '[[u]]a [[u]]b[[/u]] c[[/u]] |<d>', 'a good pair after nested marks');
  same(parts('[[u]]a [[u]]b[[/u]]'), '[[u]]a |<b>', 'a forgotten mark before a good pair');
  same(parts('[u]a[/u] [[U]]b[[/U]]'), '[u]a[/u] [[U]]b[[/U]]', 'other brackets are not marks');
  // shortened by the server: in the middle of the pair, of a mark, with and without "…"
  for (const t of ['a [[u]]bcd…', 'a [[u]]bcd', 'a [[u]]bcd[[/u…', 'a [[u]]bcd[[/', 'a [[u]]bcd[[…', 'a [[u]]bcd[[/u]…']) {
    const p = parts(t, { cut: true });
    assert(!/\[\[|\]\]|<|>/.test(p) && p.replace(/\|/g, '').replace('…', '') === 'a bcd', `shortened text ${t}: ${p}`);
  }
  same(parts('[[u]]a[[/u]] [[u]]b…', { cut: true }), '<a>| b…', 'a whole pair in a shortened text');
  same(R.plainUnderline('a [[u]]b[[/u]] c'), 'a b c', 'text only');
  same([R.plainUnderline(null), R.plainUnderline(undefined), R.plainUnderline('a [[u]]b')], ['', '', 'a [[u]]b'], 'text only: nothing, not closed');
  same(html(el(R.UnderlineText, { text: null })), '', 'no text');
  // a long text with very many marks is still quick (no look-ahead per mark)
  const t0 = Date.now();
  R.underlineParts('[[u]]'.repeat(50000));
  assert(Date.now() - t0 < 2000, 'many marks are slow');
}

// ---------------------------------------------------------------------------------------------------------- U-02 … U-04
const MARKED = { q: 'The reply was [[u]]candid[[/u]] and short.', o: 'a [[u]]frank[[/u]] talk', e: '[[u]]Open[[/u]] means candid.' };
const WORD = { q: 'candid', o: 'frank', e: 'Open' };
async function ruleScreens(over = {}) {
  const n = await screens(over, MARKED, (name, shows, h) => {
    assert(!/\[\[\/?u\]\]/.test(h), `${name}: a raw mark is shown: ${/.{0,60}\[\[\/?u\]\].{0,20}/.exec(h)}`);
    same(underlined(h), [...shows].map((k) => WORD[k]), `${name}: the underlined words`);
  });
  // the screen-reader name of a Mistake Vault card is words, not marks
  const h = await SCREENS['mistake card'][2](loader(over), MARKED);
  assert(h.includes('aria-label="Mistake: The reply was candid and short."'), 'the name of a mistake card');
  return `${n} screens`;
}
const OPEN = { q: 'The [[u]]candid reply.', o: 'one [[u]]two', e: 'Because [[u]]so.' };
async function ruleUnclosed(over = {}) {
  await screens(over, OPEN, (name, shows, h) => {
    same(underlined(h), [], `${name}: something is underlined`);
    for (const k of shows) assert(h.includes(OPEN[k]), `${name}: the text is not shown as typed: ${OPEN[k]}`);
  });
}
const EVIL = ['<script>window.x = 1</script>', '<img src=x onerror=alert(1)>', '[[u]]<img src=x onerror=alert(1)>[[/u]]', '[[u]]<script>window.x = 1</script>[[/u]]', '[[u]]</u><svg onload=alert(1)>[[/u]]', '"><iframe src="javascript:alert(1)"></iframe>'];
async function ruleText(over = {}) {
  for (const e of EVIL) {
    await screens(over, { q: `Q ${e}`, o: `O ${e}`, e: `E ${e}` }, (name, shows, h) => {
      assert(!/<(script|img|iframe)\b|<svg[^>]*onload|<[^>"]*\sonerror=/i.test(h.replace(/"[^"]*"/g, '""')), `${name}: HTML came out of the text ${e}`);
      const shown = (h.match(/&lt;(script|img|\/u|iframe)/g) || []).length;
      assert(shown >= shows.length, `${name}: the text is hidden: ${e}`);
    });
  }
  return `${EVIL.length} hostile texts`;
}

// ---------------------------------------------------------------------------------------------------------------- U-05
async function ruleResult(over = {}) {
  const L = loader(over);
  const page = await L(RESULT_FX).default({ searchParams: Promise.resolve({ underline: '1', filter: 'all', q: '1' }) });
  const h = html(page);
  assert(h.includes('data-result-section="review"'), 'the review');
  const review = h.slice(h.indexOf('data-result-section="review"'));
  const visible = review.replace(/This mark has no pair[^<]*|One \[\[u\]\]two|Three \[\[\/u\]\] four/g, '');
  assert(!/\[\[\/?u\]\]/.test(visible), 'a raw mark on the result page');
  assert(/data-question-stem=""[\s\S]*?The judge gave a <u [^>]*>candid<\/u>/.test(review), 'the open question: question 1 is not underlined');
  assert(/<u [^>]*>Proud<\/u>/.test(review) && /as in a <u [^>]*>frank<\/u> talk/.test(review) && /<u [^>]*>Candid<\/u> means frank/.test(review), 'the open question: options and explanation');
  assert((review.match(/data-review-cell=/g) || []).length > 10, 'the question grid');
  assert(!/<script>window\.__pwned|<img src=x/.test(h), 'HTML on the result page');
  // every question shows its marks when it is the open one
  const V = L(RESULT);
  const find = (n) => (!n || typeof n !== 'object' ? null : Array.isArray(n) ? n.map(find).find(Boolean) : n.type === V.ResultView ? n.props.data : find(n.props && n.props.children));
  const data = find(page);
  assert(data, 'the fixture data');
  const all = { ...data, reviewQuestions: data.reviewQuestions.map((q) => ({ ...q, questionText: 'A [[u]]row[[/u]] of text.' })) };
  const orders = all.reviewQuestions.slice(0, 12).map((q) => q.questionOrder);
  for (const n of orders) {
    const every = html(el(V.ResultView, { data: all, coinsEnabled: false, initialFilter: 'all', initialQ: n }));
    const card = every.slice(every.indexOf('data-review-card='));
    const vis = every.replace(/This mark has no pair[^<]*|One \[\[u\]\]two|Three \[\[\/u\]\] four/g, ''); // the fixture's own unpaired marks stay as typed
    assert(/A <u [^>]*>row<\/u> of text\./.test(card) && !/\[\[u\]\]/.test(vis), `question ${n}: the open question does not show the marks`);
  }
  return `${orders.length} questions opened`;
}

// ---------------------------------------------------------------------------------------------------------------- U-06
const CONSOLES = { 'app/(exam)/mock-tests/[id]/take/player-client.tsx': 'the mock console (also Daily 10Q and adaptive tests)', 'components/live-test/live-test-player-client.tsx': 'live tests', 'app/(site)/battles/[id]/arena-client.tsx': 'battles' };
function ruleConsoles(over = {}) {
  for (const [f, what] of Object.entries(CONSOLES)) {
    const s = code(over[f] ?? read(f));
    assert(/import \{ QuestionRenderer \} from "@\/components\/assessment\/question-renderer";/.test(s) && /import \{ QuestionOptions(?:, [^}]*)? \} from "@\/components\/assessment\/question-options";/.test(s), `${what}: not the shared parts`);
    assert(/<QuestionRenderer\b/.test(s) && /<QuestionOptions\b/.test(s), `${what}: the shared parts are not shown`);
    same(rawText(f, over[f] ?? read(f)), [], `${what}: raw text`);
  }
  // Daily 10Q opens the standard mock player
  assert(/const quizTargetHref = `\/mock-tests\/\$\{/.test(over['components/current-affairs/current-affairs-daily-quiz-card.tsx'] ?? read('components/current-affairs/current-affairs-daily-quiz-card.tsx')), 'Daily 10Q has its own player');
}

// ---------------------------------------------------------------------------------------------------------- U-07 / U-08
/** names that hold a question's, an option's or an explanation's text */
const FIELD = new Set(['questionText', 'question_text', 'optionText', 'option_text', 'content_text', 'stemPreview', 'questionTextSnippet', 'otherLanguageStem', 'explanationMd', 'explanation_md', 'statement', 'stem']);
const SHORTENED = new Set(['stemPreview', 'questionTextSnippet']);
/** the places of a source that SHOW such a text without the renderer (element text, title, aria-label), as source text */
function rawText(file, src, { texts = false } = {}) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const leaves = (e) => {
    if (!e) return [];
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) return leaves(e.expression);
    if (ts.isConditionalExpression(e)) return [...leaves(e.whenTrue), ...leaves(e.whenFalse)];
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return leaves(e.right);
      return [...leaves(e.left), ...leaves(e.right)];
    }
    if (ts.isTemplateExpression(e)) return e.templateSpans.flatMap((s) => leaves(s.expression));
    // text.slice(…), text.trim(): still the text
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) return leaves(e.expression.expression);
    return [e];
  };
  const isField = (e) => {
    const name = ts.isPropertyAccessExpression(e) ? e.name.text : ts.isIdentifier(e) ? e.text : null;
    if (name === null) return false;
    if (FIELD.has(name)) return true;
    if (!texts || !ts.isPropertyAccessExpression(e)) return false;
    const of = e.expression.getText(sf);
    return (name === 'text' && /^(o|opt|option|q|view)$/.test(of)) || (name === 'preview' && of === 'q') || (name === 'explanation' && !/^[A-Zt](\.|$)/.test(of));
  };
  const walk = (n) => {
    if (ts.isJsxExpression(n) && n.expression) {
      const shown = ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent);
      const attr = ts.isJsxAttribute(n.parent) ? n.parent.name.getText(sf) : null;
      if (shown || attr === 'title' || attr === 'aria-label') for (const l of leaves(n.expression)) if (isField(l)) found.push(`${attr ? `${attr}=` : ''}${l.getText(sf)}`);
    }
    if (ts.isJsxSelfClosingElement(n) && n.tagName.getText(sf) === 'UnderlineText') {
      const a = Object.fromEntries(n.attributes.properties.map((p) => [p.name.getText(sf), p]));
      const t = a.text && a.text.initializer.getText(sf);
      if (t && [...SHORTENED].some((s) => t.includes(s)) && !a.cut) found.push(`not "cut": ${t}`);
      if (t && a.cut && ![...SHORTENED, 'q.preview'].some((s) => t.includes(s))) found.push(`a full text is "cut": ${t}`);
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return found;
}
/** every admin view, and how often it uses the renderer */
const ADMIN = {
  'components/admin/admin-question-manager.tsx': 2,
  'components/admin/admin-question-reports-manager.tsx': 3,
  'components/admin/admin-bulk-import-studio.tsx': 1,
  'components/admin/questions/review-queue.tsx': 3,
  'components/admin/questions/generate-questions.tsx': 2,
  'components/admin/questions/bulk-image-slots.tsx': 1,
  'components/admin/questions/bulk-check-view.tsx': 2,
  'components/admin/questions/subtopic-map-review.tsx': 1,
  'components/admin/current-affairs/current-affairs-quiz-modal.tsx': 1,
  'components/admin/adaptive/admin-adaptive-manager.tsx': 3,
  'components/admin/adaptive/adaptive-analytics-view.tsx': 2,
};
function ruleAdmin(over = {}) {
  for (const [f, n] of Object.entries(ADMIN)) {
    const s = over[f] ?? read(f);
    same(rawText(f, s, { texts: true }), [], `${f}: raw text`);
    const used = (code(s).match(/<UnderlineText\b/g) || []).length;
    assert(used >= n, `${f}: the renderer is used ${used} times, not ${n}`);
  }
  assert(/<Highlight text=\{r\.group === "Questions" \? plainUnderline\(r\.label, \{ cut: true \}\) : r\.label\} q=\{q\} \/>/.test(over[SEARCH] ?? read(SEARCH)), 'the admin search shows the marks');
  // REVIEW-STUDENT-FIXPACK (owner, 17 Dec 2026): the bulk reject and the fast-review result lists share one helper, stemOf
  const rq = over['components/admin/questions/review-queue.tsx'] ?? read('components/admin/questions/review-queue.tsx');
  assert(/const stemOf = \(id: string\) => plainUnderline\(items\.find\(\(i\) => i\.versionId === id\)\?\.stemPreview, \{ cut: true \}\)\.slice\(0, 60\)/.test(rq) && (rq.match(/\{stemOf\(f\.id\)\}/g) || []).length === 2, 'the "not rejected" list shows the marks');
  return `${Object.keys(ADMIN).length} views + search`;
}
const SEARCH = 'components/admin/admin-search.tsx';
/** descriptive (essay) prompts: their own table and their own editor, no [[u]] marks */
const OTHER = new Set(['app/(site)/faculty/evaluations/[id]/eval-console-client.tsx', 'app/(site)/descriptive/submissions/[id]/page.tsx', 'app/(site)/descriptive/page.tsx', 'app/(site)/descriptive/[id]/write/writing-client.tsx', 'app/(site)/descriptive/[id]/page.tsx']);
function files(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.tsx') && !e.name.endsWith('.fixture.tsx')).map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'));
}
const ALL = [...files('app'), ...files('components')];
const SWEPT = new Map();
function ruleSweep(over = {}) {
  const listed = new Set([...Object.values(SCREENS).map((s) => s[0]), RESULT]);
  const bad = [];
  for (const f of ALL) {
    if (OTHER.has(f)) continue;
    // an unchanged file is read once
    const found = over[f] === undefined && SWEPT.has(f) ? SWEPT.get(f) : rawText(f, over[f] ?? read(f), { texts: listed.has(f) });
    if (over[f] === undefined) SWEPT.set(f, found);
    for (const r of found) bad.push(`${f}: ${r}`);
  }
  same(bad, [], 'question text without the renderer');
  return `${ALL.length} files`;
}

// ---------------------------------------------------------------------------------------------------------------- U-09
function ruleSafe(over = {}) {
  const u = code(over[UNDER] ?? read(UNDER));
  assert(!/process\.env|fetch\(|supabase|"use server"|"use client"|localStorage|DOMParser|useState|useEffect/.test(u), 'the renderer does more than show text');
  same([...u.matchAll(/^import .*$/gm)].map((m) => m[0]), ['import React from "react";'], 'the imports of the renderer');
  for (const f of [UNDER, ...Object.keys(ADMIN), ...new Set(Object.values(SCREENS).map((s) => s[0])), RESULT]) assert(!/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write/.test(code(over[f] ?? read(f))), `${f}: HTML is written`);
  // only one renderer: nobody else reads the marks (the editor's button and the AI prompt write them)
  const own = ALL.filter((f) => f !== UNDER && /\\\[\\\[\(?\\?\/?/.test(code(over[f] ?? read(f))) && /u\\\]\\\]/.test(code(over[f] ?? read(f))));
  same(own, [], 'a second reader of the marks');
  // what is stored and checked stays: no service, import step or API imports the renderer
  const server = ['services', 'lib'].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name)).map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/')));
  same(server.filter((f) => (over[f] ?? read(f)).includes('questions/underline-text')), [], 'server code uses the renderer');
}

(async () => {
  console.log('UNDERLINE-RENDER · [[u]] marks are a real underline on every question screen — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  const W = (x) => `<UnderlineText text={${x}} />`;
  await go('U-01 the one renderer', ruleRenderer, [
    ['an unclosed mark underlines the rest', UNDER, 'if (j === undefined) continue;', 'if (j === undefined) { plain(at, marks[i].at); out.push({ text: text.slice(marks[i].end), u: true }); return out; }'],
    ['nested marks are underlined', UNDER, 'if (j === i + 1) {', 'if (j > i) {'],
    ['a broken mark is hidden', UNDER, '.replace(MARKS, "") : raw;', '.replace(MARKS, "") : raw.replace(MARKS, "");'],
    ['a shortened text keeps its broken mark', UNDER, 'const t = cut ? ', 'const t = cut && false ? '],
    ['half a mark stays', UNDER, 'raw.replace(HALF_MARK, "")', 'raw'],
    ['only the first pair', UNDER, 'at = marks[j].end;\n    }', 'at = marks[j].end;\n      break;\n    }'],
  ]);
  await go('U-02 every student screen underlines, no raw mark', ruleScreens, [
    ['exam question', Q, W('questionText'), '{questionText}'],
    ['exam options', O, W('option.text'), '{option.text}'],
    // UI-3: the ONE answer player — each control breaks practice, the drill and the mock review at once
    ['player question (practice · drill · review)', STEM, W('text'), '{text}'],
    ['player option', OPTS, W('o.text'), '{o.text}'],
    ['player explanation', FEEDBACK, W('text'), '{text}'],
    ['live result question', LIVE, W('q.questionText'), '{q.questionText}'],
    ['live result option', LIVE, W('opt.text'), '{opt.text}'],
    ['live result explanation', LIVE, W('q.explanation'), '{q.explanation}'],
    ['mistake card', VAULT, W('mistake.questionText'), '{mistake.questionText}'],
    ['mistake card name', VAULT, 'plainUnderline(mistake.questionText).slice', 'mistake.questionText.slice'],
    ['revise today', HEALTH, W('item.questionText'), '{item.questionText}'],
    ['mistake detail question', DETAIL, W('mistake.questionText'), '{mistake.questionText}'],
    ['mistake detail option', DETAIL, W('opt.text'), '{opt.text}'],
    ['mistake detail explanation', DETAIL, W('mistake.explanation'), '{mistake.explanation}'],
    ['drill question off the player', DRILL, '<QuestionStem text={currentQ.question_text}', '<QuestionStem text={currentQ.question_text.replace(/\\[\\[\\/?u\\]\\]/g, "")}'],
    ['practice question off the player', PRACTICE, '<QuestionStem text={view.text}', '<QuestionStem text={view.text.replace(/\\[\\[\\/?u\\]\\]/g, "")}'],
    ['drill result question', DRILLED, W('ev.question_text'), '{ev.question_text}'],
    ['drill result option', DRILLED, W('opt.content_text || opt.option_text'), '{opt.content_text || opt.option_text}'],
    ['drill result explanation', DRILLED, W('ev.explanation'), '{ev.explanation}'],
    ['corrected question', CORRECTED, W('correction.questionText'), '{correction.questionText}'],
    ['corrected option', CORRECTED, W('o.text'), '{o.text}'],
    ['corrected explanation', CORRECTED, W('correction.explanation'), '{correction.explanation}'],
    ['landing question', LANDING, W('q.text'), '{q.text}'],
    ['landing option', LANDING, W('o.text'), '{o.text}'],
    ['landing explanation', LANDING, W('q.explanation'), '{q.explanation}'],
    ['lesson question', LESSON, W('q.questionText'), '{q.questionText}'],
    ['lesson option', LESSON, W('opt.optionText'), '{opt.optionText}'],
    ['lesson explanation', LESSON, W('q.explanation'), '{q.explanation}'],
    ['preview question', PREVIEW, W('questionText'), '{questionText}'],
    ['preview option', PREVIEW, W('option.text'), '{option.text}'],
    ['the marks vanish without an underline', UNDER, 'p.u ? (', 'p.u && false ? ('],
  ]);
  await go('U-03 an unclosed [[u]] is plain text on every screen', ruleUnclosed, [
    ['it underlines the rest', UNDER, 'if (j === undefined) continue;', 'if (j === undefined) { plain(at, marks[i].at); out.push({ text: text.slice(marks[i].end), u: true }); return out; }'],
    ['it is hidden', UNDER, '.replace(MARKS, "") : raw;', '.replace(MARKS, "") : raw.replace(MARKS, "");'],
    ['a screen calls a full text shortened', O, W('option.text'), '<UnderlineText text={option.text} cut />'],
  ]);
  await go('U-04 <script> and <img onerror> stay text on every screen', ruleText, [
    ['the underlined word as HTML', UNDER, '            {p.text}\n          </u>', '            <i dangerouslySetInnerHTML={{ __html: p.text }} />\n          </u>'],
    ['the plain text as HTML', UNDER, '<React.Fragment key={i}>{p.text}</React.Fragment>', '<span key={i} dangerouslySetInnerHTML={{ __html: p.text }} />'],
    ['an option as HTML', O, W('option.text'), '<i dangerouslySetInnerHTML={{ __html: option.text }} />'],
    ['tags are removed, not shown', UNDER, 'const raw = text.slice(from, to);', 'const raw = text.slice(from, to).replace(/<[^>]*>/g, "");'],
  ]);
  await go('U-05 the result page: the open question shows the marks', ruleResult, [
    ['the open question', STEM, W('text'), '{text}'],
    ['the open question\'s options', OPTS, W('o.text'), '{o.text}'],
    ['the fixture lost its marks', RESULT_FX, 'a [[u]]candid[[/u]] reply', 'a candid reply'],
  ]);
  const PLAYER = 'app/(exam)/mock-tests/[id]/take/player-client.tsx';
  await go('U-06 mock console, Daily 10Q, live tests, battles: the shared parts', ruleConsoles, [
    ['the console shows its own text', PLAYER, '{currentQ && (\n              <QuestionRenderer', '{currentQ?.questionText}\n            {currentQ && (\n              <QuestionRenderer'],
    ['a battle has its own options', 'app/(site)/battles/[id]/arena-client.tsx', '<QuestionOptions', '<MyOptions'],
    ['another question part in live tests', 'components/live-test/live-test-player-client.tsx', '"@/components/assessment/question-renderer"', '"@/components/live-test/question"'],
    ['Daily 10Q gets its own player', 'components/current-affairs/current-affairs-daily-quiz-card.tsx', 'const quizTargetHref = `/mock-tests/', 'const quizTargetHref = `/daily/'],
  ]);
  await go('U-07 admin views', ruleAdmin, [
    ['question list', 'components/admin/admin-question-manager.tsx', W('q.statement'), '{q.statement}'],
    ['reports list', 'components/admin/admin-question-reports-manager.tsx', W('r.questionText || "No question text available"'), '{r.questionText || "No question text available"}'],
    ['a report’s options', 'components/admin/admin-question-reports-manager.tsx', W('opt.text'), '{opt.text}'],
    ['review list', 'components/admin/questions/review-queue.tsx', '<UnderlineText text={i.stemPreview} cut />', '{i.stemPreview}'],
    ['a shortened preview is not called shortened', 'components/admin/questions/review-queue.tsx', '<UnderlineText text={i.stemPreview} cut />', W('i.stemPreview')],
    ['a full text is called shortened', 'components/admin/admin-question-manager.tsx', W('q.statement'), '<UnderlineText text={q.statement} cut />'],
    ['the "not rejected" list', 'components/admin/questions/review-queue.tsx', ', { cut: true }).slice', ').slice'],
    ['image slots', 'components/admin/questions/bulk-image-slots.tsx', W('rows[row].question_text'), '{rows[row].question_text}'],
    ['a tooltip', 'components/admin/questions/bulk-check-view.tsx', 'plainUnderline(row.question_text)', 'row.question_text'],
    ['an adaptive tooltip', 'components/admin/adaptive/admin-adaptive-manager.tsx', 'title={plainUnderline(item.question_text)}', 'title={item.question_text}'],
    ['subtopic review', 'components/admin/questions/subtopic-map-review.tsx', '<UnderlineText text={q.preview || "(no text)"} cut />', '{q.preview || "(no text)"}'],
    ['importer preview explanation', 'components/admin/admin-bulk-import-studio.tsx', W('currentPreviewQuestion.explanation'), '{currentPreviewQuestion.explanation}'],
    ['search', SEARCH, 'r.group === "Questions" ? plainUnderline(r.label, { cut: true }) : r.label', 'r.label'],
  ]);
  await go('U-08 no other screen shows question text raw', ruleSweep, [
    ['a new place in the Mistake Vault', 'app/(site)/mistakes/page.tsx', '<MistakeCard ', '<p>{m.questionText}</p><MistakeCard '],
    ['a shortened text', 'app/(site)/mistakes/page.tsx', '<MistakeCard ', '<p>{m.questionText.slice(0, 40)}</p><MistakeCard '],
    ['a tooltip', 'app/(site)/mistakes/page.tsx', '<MistakeCard ', '<p title={`Q: ${m.questionText}`}>x</p><MistakeCard '],
    ['a text behind a condition', 'app/(site)/mistakes/page.tsx', '<MistakeCard ', '<p>{m.questionText && (m.questionText || "none")}</p><MistakeCard '],
  ]);
  await go('U-09 text only; one reader; stored data untouched', ruleSafe, [
    ['the renderer writes HTML', UNDER, '{p.text}\n          </u>', '<i dangerouslySetInnerHTML={{ __html: p.text }} />\n          </u>'],
    ['the renderer asks a server', UNDER, 'const open: number[] = [];', 'const open: number[] = []; fetch("/x");'],
    ['a second reader of the marks', VAULT, 'const status = STATUS', 'const t = mistake.questionText.replace(/\\[\\[\\/?u\\]\\]/g, "");\n  const status = STATUS'],
    ['the import strips the marks', 'services/question-factory/question-csv-importer.service.ts', 'import ', 'import { plainUnderline } from "@/components/questions/underline-text";\nimport '],
  ]);
  console.log(`\nUNDERLINE-RENDER: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
