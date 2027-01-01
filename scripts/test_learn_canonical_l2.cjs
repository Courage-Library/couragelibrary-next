#!/usr/bin/env node
/**
 * LEARN-CANONICAL L2 (decision 118) — the Learn tab (/learn). Owner rules, mockup approved 21 Dec 2026. Offline: pure
 * model + the loader run against recording mocks + a server render of the list; no network, no database.
 *   L2-01 status words: Read / In progress / Not started only (no mastery labels anywhere in the tab's code)
 *   L2-02 all lessons free: a PRO / locked lesson is listed like any other; no lock, no Pro tag, no access read in the tab
 *   L2-03 topics: a live course keeps every topic ("Lesson coming soon" + "Practice N", N = real count ≤ 10); a course
 *         that is not live keeps only topics with a lesson; current-affairs topics are not lessons
 *   L2-04 Hindi medium: the Hindi lesson when published, else the English one marked "Hindi coming soon"; English medium
 *         never marks
 *   L2-05 "Counts for": only the student's OWN other exams that have the lesson; never the current exam
 *   L2-06 search: every word in the lesson title or topic name, any case; an empty query lists nothing
 *   L2-07 "Choose exam": /settings/exams once that route exists (SETTINGS_EXAMS_READY = the route file), else
 *         /onboarding (onboarding on) or /exams; visitors → /exams
 *   L2-08 loader: visitor → ALL + Choose exam; student without exam → ALL + Choose exam; 2 exams + live course → COURSE
 *         (exam picker data, ?course= links, Counts for, Continue reading = a lesson in progress); not live → PARTIAL;
 *         not live and no lesson → EMPTY; "all" → ALL without Choose exam; QA test content never listed; one exam's
 *         failed read drops that exam only; no access check called
 *   L2-09 page + list render: modes wired (Choose exam / being written / No lessons for <exam> yet / Search all exams);
 *         status badges; coming-soon rows with Practice N and never a lesson link; no Pro / lock markup
 *   L2-10 lesson end: "Practice N on this topic" (primary) + "Next lesson: <name>" link (UX-FIX-1: one spelling)
 *   L2-11 nav (UI-0 FOUNDATION, owner 31 Dec 2026): Today · Practice · Mocks · Learn (sidebar + phone bar), no More —
 *         Current Affairs + Mistake Vault in the avatar sheet on phones; Learn active on
 *         /learn, its lessons and /hi/learn
 *   L2-12 Home keeps a one-tap mocks entry for every student (owner 21 Dec 2026, after the centre "Today's mock" bar
 *         button went): the phone bar's Mocks tab and the sidebar's Mocks item link /mock-tests whatever the flags, on
 *         Today too (the dashboard lives in the student shell). UI-1 TODAY D7 (owner, 1 Jan 2027) removed the quick-action
 *         tiles, so the "Take Mock Test" card is no longer the entry; Today's plan links today's mocks as plan items.
 *   L2-13 negative controls: each mutated copy must FAIL its check
 * Run: node scripts/test_learn_canonical_l2.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const compile = (src, filename) =>
  ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
require.extensions['.ts'] = (m, filename) => m._compile(compile(fs.readFileSync(filename, 'utf8'), filename), filename);
require.extensions['.tsx'] = require.extensions['.ts'];

const STUBS = {};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return origLoad.apply(this, arguments);
};

function loadTs(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(compile(src ?? read(rel), filename), filename);
  return m.exports;
}
function mut(src, from, to) {
  if (!src.includes(from)) throw new Error(`mutation does not apply: ${from.slice(0, 90)}`);
  return src.split(from).join(to);
}

const SRC = {
  model: read('lib/learning/learn-index.ts'),
  service: read('services/learning/learn-index.service.ts'),
  client: read('components/learning/learn-index-client.tsx'),
  page: read('app/(site)/learn/page.tsx'),
  lesson: read('components/learning/master-lesson-page.tsx'),
  nav: read('lib/nav/student-nav.ts'),
  shell: read('components/nav/student-shell.tsx'),
  dash: read('app/(site)/dashboard/page.tsx'),
};

// ------------------------------------------------------------------------------------------------ fixtures
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SEC = id(1);
const U_PCT = id(2);
const U_TW = id(3);
const U_CA = id(4);
const T_PCT = id(11);
const T_TW = id(12);
const T_CA = id(13);
const N_PCT = id(21);
const N_SUCC = id(22);
const N_TW = id(23);
const D1 = id(31);
const D2 = id(32);
const PATHS = { [N_PCT]: 'quantitative-aptitude.percentage', [N_SUCC]: 'quantitative-aptitude.percentage.successive-change', [N_TW]: 'quantitative-aptitude.time-and-work', [T_CA]: 'general-awareness.current-affairs' };
const lesson = (o) => ({ documentId: o.id, nodeId: o.node, name: o.name, nodeType: 'TOPIC', position: o.pos || 1, href: `/learn/${PATHS[o.node].split('.').join('/')}`, hiAvailable: !!o.hi, access: o.access || 'FREE', locked: !!o.locked, status: 'NOT_STARTED', minutes: o.minutes ?? 10 });
function courseData(slug, title, { lessons = 'both', examId = id(900 + slug.length) } = {}) {
  const all = [lesson({ id: D1, node: N_PCT, name: 'Percentage', hi: true, access: 'PRO', locked: true, minutes: 12 }), lesson({ id: D2, node: N_SUCC, name: 'Successive change', pos: 2, minutes: 8 })];
  return {
    exam: { id: examId, slug, title },
    state: 'AVAILABLE',
    lessons: lessons === 'both' ? all : lessons === 'one' ? all.slice(0, 1) : [],
    nodes: [
      { id: SEC, parentId: null, kind: 'SECTION', title: 'Quantitative Aptitude', slug: 'quantitative-aptitude', order: 1, weightageTier: null, mapped: [] },
      { id: U_PCT, parentId: SEC, kind: 'UNIT', title: 'Percentage', slug: 'percentage', order: 1, weightageTier: 'HIGH_YIELD', mapped: [{ nodeId: N_PCT, topicId: T_PCT }] },
      { id: U_TW, parentId: SEC, kind: 'UNIT', title: 'Time and Work', slug: 'time-and-work', order: 2, weightageTier: null, mapped: [{ nodeId: N_TW, topicId: T_TW }] },
      { id: U_CA, parentId: SEC, kind: 'UNIT', title: 'Current Affairs', slug: 'current-affairs', order: 3, weightageTier: null, mapped: [{ nodeId: T_CA, topicId: T_CA }] },
    ],
    paths: PATHS,
    practice: [[T_TW, 25], [T_PCT, 3], [T_CA, 4]],
  };
}

// a recording thenable query builder over fixture tables (filters: eq / in on plain columns)
function client(tables, rpcs, log) {
  const from = (table) => {
    const q = { table, filters: [] };
    const b = {
      select: () => b,
      eq: (c, v) => (q.filters.push((r) => !(c in r) || r[c] === v), b),
      in: (c, vs) => (q.filters.push((r) => !(c in r) || vs.includes(r[c])), b),
      not: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: () => b,
      then: (res, rej) => {
        log.push(`from:${table}`);
        const t = tables[table];
        const out = typeof t === 'function' ? t() : { data: (t || []).filter((r) => q.filters.every((f) => f(r))), error: null };
        return Promise.resolve(out).then(res, rej);
      },
    };
    return b;
  };
  return { from, rpc: (fn) => (log.push(`rpc:${fn}`), Promise.resolve(rpcs[fn] ? rpcs[fn]() : { data: null, error: { message: 'unknown rpc' } })) };
}

function setupLoader({ signedIn = true, picks = [], language = 'en', courses = {}, live = [], progress = [], onboarding = true, failExam = null, testFlag = true } = {}) {
  const log = [];
  const S1 = id(500);
  const servable = [
    { document_id: D1, node_id: N_PCT, topic_id: N_PCT, chapter_position: 1, hi_current: true },
    { document_id: D2, node_id: N_SUCC, topic_id: N_PCT, chapter_position: 2, hi_current: false },
    { document_id: id(33), node_id: N_TW, topic_id: N_TW, chapter_position: 1, hi_current: false },
  ];
  const tables = {
    learning_documents: [
      { id: D1, is_test_content: false },
      { id: D2, is_test_content: false },
      { id: id(33), is_test_content: testFlag },
    ],
    document_versions: [
      { document_id: D1, blocks: [], lesson_meta: { title: 'Percentage' } },
      { document_id: D2, blocks: [], lesson_meta: { title: 'Successive change' } },
      { document_id: id(33), blocks: [], lesson_meta: { title: 'QA test lesson' } },
    ],
    canonical_taxonomy_nodes: [
      { id: S1, name: 'Quantitative Aptitude', slug: 'quantitative-aptitude', hierarchy_path: 'quantitative-aptitude', display_order: 1, root_subject_id: S1, is_active: true },
      { id: N_PCT, name: 'Percentage', slug: 'percentage', hierarchy_path: PATHS[N_PCT], display_order: 1, root_subject_id: S1, is_active: true },
      { id: N_SUCC, name: 'Successive change', slug: 'successive-change', hierarchy_path: PATHS[N_SUCC], display_order: 1, root_subject_id: S1, is_active: true },
      { id: N_TW, name: 'Time and Work', slug: 'time-and-work', hierarchy_path: PATHS[N_TW], display_order: 2, root_subject_id: S1, is_active: true },
    ],
    user_lesson_progress: progress,
  };
  const db = client(tables, { fn_servable_node_lessons: () => ({ data: servable, error: null }) }, log);
  let accessCalls = 0;
  STUBS['server-only'] = {};
  STUBS['next/cache'] = { unstable_cache: (fn) => (...a) => fn(...a) };
  STUBS['@/lib/supabase/server'] = { createServerSupabaseClient: async () => db, createAdminServerSupabaseClient: () => db, createPublicServerSupabaseClient: () => db };
  STUBS['@/lib/auth/access'] = { getAccess: async () => (signedIn ? { state: 'user', user: { id: id(1) }, access: { permissions: new Set() } } : { state: 'anon' }) };
  STUBS['@/lib/exams/exam-page-server'] = { userContentLanguage: async () => language };
  STUBS['@/lib/onboarding/server'] = { getOnboardingState: async () => ({ status: null, language: 'en', examSlugs: picks, goalIds: [], goalSlugs: [] }) };
  STUBS['@/lib/onboarding/flag'] = { isOnboardingEnabled: () => onboarding };
  STUBS['@/lib/access/policy'] = { accessMany: async () => ((accessCalls += 1), new Map()) };
  STUBS['@/services/learning/master-lesson.service'] = { LEARN_CACHE_TAG: 'learn' };
  STUBS['@/services/learning/topic-canon.service'] = { loadTopicCanon: async () => ({ subToTopic: {}, topicToSub: {} }) };
  STUBS['@/services/learning/course.service'] = {
    learnCourseData: async (slug) => {
      if (slug === failExam) throw new Error('COURSE_DATA_UNAVAILABLE');
      return courses[slug] ?? null;
    },
    isCourseLive: async (examId) => live.includes(examId),
  };
  return { log, accessCalls: () => accessCalls };
}

// ------------------------------------------------------------------------------------------------ checks
const results = [];
async function test(name, fn) {
  try {
    const detail = await fn();
    results.push([true, name, detail || '']);
  } catch (e) {
    results.push([false, name, String((e && e.message) || e)]);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const flat = (subjects) => subjects.flatMap((s) => s.topics.flatMap((t) => t.lessons));

const STRUCTURE = (M, CS, opts = {}) => {
  const data = courseData('ssc-cgl', 'SSC CGL');
  return CS.buildCourseStructure({ nodes: data.nodes, lessons: data.lessons, paths: data.paths, practice: new Map(data.practice), status: opts.status || new Map([[D2, 'COMPLETED']]) });
};

function checkStatus(model = SRC.model, client = SRC.client, page = SRC.page) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  assert(JSON.stringify(M.LEARN_STATUS_TEXT) === JSON.stringify({ COMPLETED: 'Read', READING: 'In progress', NOT_STARTED: 'Not started' }), `status words ${JSON.stringify(M.LEARN_STATUS_TEXT)}`);
  const all = model + client + page;
  const banned = all.match(/\b(Weak|Strong|Mastered|Mastery|Needs work|Done|New)\b(?=["'`<\s])/);
  assert(!banned, `a mastery / old status word in the tab: ${banned && banned[0]}`);
  const m = M.statusMap([{ document_id: 'a', status: 'READING' }, { document_id: 'a', status: 'COMPLETED' }, { document_id: 'b', status: 'COMPLETED' }, { document_id: 'b', status: 'READING' }, { document_id: 'c', status: 'X' }]);
  assert(m.get('a') === 'COMPLETED' && m.get('b') === 'COMPLETED' && m.get('c') === 'NOT_STARTED', 'COMPLETED wins over READING in any order');
  return 'Read · In progress · Not started';
}

function checkFree(model = SRC.model, client = SRC.client, page = SRC.page, service = SRC.service) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  const CS = loadTs('lib/learning/course-structure.ts');
  const subjects = M.subjectsFromCourse(STRUCTURE(M, CS), { partial: false, language: 'en' });
  const pro = flat(subjects).find((l) => l.id === D1);
  assert(pro && pro.href === '/learn/quantitative-aptitude/percentage' && !('locked' in pro) && !('access' in pro), `a PRO-tier lesson is not listed as a free lesson: ${JSON.stringify(pro)}`);
  const ui = client + page;
  assert(!/\bLock\b|tone="pro"|>Pro<|\bPro lesson|locked|\.access\b/.test(ui), 'the tab renders a lock / Pro tag / access state');
  assert(!/accessMany|fn_access_allowed|applyLessonAccess|getLessonAccess/.test(service), 'the tab loader reads lesson access (every lesson is free)');
  return 'PRO-tier fixture listed plainly; no lock / Pro markup; no access read';
}

function checkTopics(model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  const CS = loadTs('lib/learning/course-structure.ts');
  const st = STRUCTURE(M, CS);
  const live = M.subjectsFromCourse(st, { partial: false, language: 'en' });
  const topics = live[0].topics;
  const tw = topics.find((t) => t.title === 'Time and Work');
  const pct = topics.find((t) => t.title === 'Percentage');
  assert(topics.length === 2 && !topics.some((t) => t.title === 'Current Affairs'), `topics ${topics.map((t) => t.title)} (CA topic must not be listed)`);
  assert(tw && tw.state === 'COMING_SOON' && tw.lessons.length === 0 && tw.practice && tw.practice.count === 10 && /topic=/.test(tw.practice.href), `coming-soon topic + Practice 10: ${JSON.stringify(tw)}`);
  assert(pct && pct.state === 'READY' && pct.lessons.length === 2 && pct.read === 1 && pct.practice.count === 3, `ready topic: ${JSON.stringify(pct && { n: pct.lessons.length, read: pct.read, p: pct.practice })}`);
  assert(M.topicLine(tw) === 'Lesson coming soon' && M.topicLine(pct) === '2 lessons · 1 read', `topic lines: ${M.topicLine(tw)} | ${M.topicLine(pct)}`);
  assert(M.practiceShortLabel(10) === 'Practice 10', 'Practice N label');
  const partial = M.subjectsFromCourse(st, { partial: true, language: 'en' });
  assert(partial.length === 1 && partial[0].topics.length === 1 && partial[0].topics[0].title === 'Percentage', `not live: only topics with a lesson (${partial.map((s) => s.topics.map((t) => t.title))})`);
  const none = M.subjectsFromCourse({ subjects: [{ ...st.subjects[0], topics: st.subjects[0].topics.filter((t) => t.state !== 'READY') }] }, { partial: true, language: 'en' });
  assert(none.length === 0, 'not live and no lesson: no subject (→ EMPTY)');
  return 'COURSE keeps coming-soon (Practice 10); PARTIAL drops them; CA not a lesson';
}

function checkHindi(model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  const CS = loadTs('lib/learning/course-structure.ts');
  const st = STRUCTURE(M, CS);
  const hi = flat(M.subjectsFromCourse(st, { partial: false, language: 'hi' }));
  const en = flat(M.subjectsFromCourse(st, { partial: false, language: 'en' }));
  const h1 = hi.find((l) => l.id === D1);
  const h2 = hi.find((l) => l.id === D2);
  assert(h1.href === '/hi/learn/quantitative-aptitude/percentage' && h1.hindiSoon === false, `Hindi published → /hi link: ${JSON.stringify(h1)}`);
  assert(h2.href === '/learn/quantitative-aptitude/percentage/successive-change' && h2.hindiSoon === true, `no Hindi → English + "Hindi coming soon": ${JSON.stringify(h2)}`);
  assert(en.every((l) => !l.hindiSoon && l.href.startsWith('/learn/')), 'English medium never marks Hindi coming soon');
  assert(M.lessonLink('/learn/a/b?course=ssc-cgl', true, 'hi').href === '/hi/learn/a/b?course=ssc-cgl', 'the course context survives the Hindi link');
  return 'hi → /hi/learn when published, else English + Hindi coming soon';
}

function checkCountsFor(model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  const map = M.countsForMap('ssc-cgl', [
    { slug: 'ssc-cgl', title: 'SSC CGL', documentIds: [D1, D2] },
    { slug: 'ssc-chsl', title: 'SSC CHSL', documentIds: [D1, D1] },
    { slug: 'ssc-gd', title: 'SSC GD', documentIds: [] },
  ]);
  assert(JSON.stringify(map.get(D1)) === '["SSC CHSL"]' && !map.has(D2), `counts for: ${JSON.stringify([...map])}`);
  return 'other own exams only; never the current one; no duplicates';
}

function checkSearch(model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  const CS = loadTs('lib/learning/course-structure.ts');
  const subjects = M.subjectsFromCourse(STRUCTURE(M, CS), { partial: false, language: 'en' });
  const q = (s) => M.searchLessons(subjects, s).map((l) => l.title).join(',');
  assert(q('SUCCESSIVE') === 'Successive change', `title, any case: ${q('SUCCESSIVE')}`);
  assert(q('percentage') === 'Percentage,Successive change', `topic name matches its lessons: ${q('percentage')}`);
  assert(q('percentage change') === 'Successive change', `every word: ${q('percentage change')}`);
  assert(q('   ') === '' && q('xyz') === '', 'empty / no match');
  return 'title + topic, all words, any case';
}

function checkChooseExam(model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  // ONBOARD-FIX-1: /settings/exams is served by the one Settings page (old sub-page → Preparation + Add an exam)
  const CATCH_ALL = 'app/(site)/settings/[[...section]]/page.tsx';
  const route = fs.existsSync(path.join(ROOT, CATCH_ALL)) && /^\s*exams: \{ category: "preparation"/m.test(fs.readFileSync(path.join(ROOT, 'lib/settings/sections.ts'), 'utf8'));
  assert(M.SETTINGS_EXAMS_READY === route, `SETTINGS_EXAMS_READY (${M.SETTINGS_EXAMS_READY}) ≠ the /settings/exams route exists (${route})`);
  assert(M.chooseExamHref(true, true, true) === '/settings/exams' && M.chooseExamHref(true, true, false) === '/onboarding' && M.chooseExamHref(true, false, false) === '/exams' && M.chooseExamHref(true, false, true) === '/exams' && M.chooseExamHref(false, true, true) === '/exams', 'Choose exam targets');
  const here = M.chooseExamHref(true, true);
  assert(fs.existsSync(path.join(ROOT, here === '/onboarding' ? 'app/(site)/onboarding/page.tsx' : here === '/exams' ? 'app/(public)/exams/page.tsx' : CATCH_ALL)), `Choose exam → ${here} has no route`);
  return `today → ${here} (Settings › My exams once it ships)`;
}

async function checkLoader(service = SRC.service) {
  const load = (opts) => {
    const ctx = setupLoader(opts);
    return { ctx, S: loadTs('services/learning/learn-index.service.ts', service) };
  };
  const CGL = courseData('ssc-cgl', 'SSC CGL', { examId: id(901) });
  const CHSL = courseData('ssc-chsl', 'SSC CHSL', { lessons: 'one', examId: id(902) });
  const GD = courseData('ssc-gd', 'SSC GD', { lessons: 'none', examId: id(903) });
  // visitor
  let { ctx, S } = load({ signedIn: false, picks: ['ssc-cgl'], courses: { 'ssc-cgl': CGL } });
  let v = await S.loadLearnIndex(null);
  assert(v.mode === 'ALL' && v.chooseExamHref === '/exams' && v.exams.length === 0 && !v.signedIn, `visitor: ${v.mode} ${v.chooseExamHref}`);
  assert(flat(v.subjects).map((l) => l.title).join(',') === 'Percentage,Successive change', `ALL lists servable lessons, never QA test content: ${flat(v.subjects).map((l) => l.title)}`);
  assert(!ctx.log.includes('from:user_lesson_progress'), 'a visitor reads no progress');
  // signed in, no exam
  ({ ctx, S } = load({ picks: [] }));
  v = await S.loadLearnIndex(null);
  assert(v.mode === 'ALL' && v.chooseExamHref === '/settings/exams' && v.exams.length === 0, `no exam: ${v.mode} ${v.chooseExamHref}`);
  // two exams, live course
  ({ ctx, S } = load({ picks: ['ssc-cgl', 'ssc-chsl'], courses: { 'ssc-cgl': CGL, 'ssc-chsl': CHSL }, live: [id(901)], progress: [{ document_id: D1, status: 'READING', updated_at: '2026-12-20T10:00:00Z' }, { document_id: D2, status: 'COMPLETED', updated_at: '2026-12-19T10:00:00Z' }] }));
  v = await S.loadLearnIndex(null);
  const l1 = flat(v.subjects).find((l) => l.id === D1);
  assert(v.mode === 'COURSE' && v.exam.slug === 'ssc-cgl' && v.exams.map((e) => e.slug).join(',') === 'ssc-cgl,ssc-chsl' && v.chooseExamHref === null, `live: ${v.mode} ${v.exam && v.exam.slug} ${v.exams.map((e) => e.slug)}`);
  assert(l1.href === '/learn/quantitative-aptitude/percentage?course=ssc-cgl' && JSON.stringify(l1.countsFor) === '["SSC CHSL"]' && l1.status === 'READING', `live lesson: ${JSON.stringify(l1)}`);
  assert(v.continueLesson && v.continueLesson.title === 'Percentage' && v.totals.read === 1, `continue reading: ${JSON.stringify(v.continueLesson)}`);
  assert(v.subjects[0].topics.some((t) => t.state === 'COMING_SOON'), 'live course keeps coming-soon topics');
  assert(ctx.accessCalls() === 0, 'the loader called the access check');
  // the second exam via ?exam=, not live (PARTIAL), plain links
  v = await S.loadLearnIndex('ssc-chsl');
  const c1 = flat(v.subjects)[0];
  assert(v.mode === 'PARTIAL' && v.exam.slug === 'ssc-chsl' && flat(v.subjects).length === 1 && c1.href === '/learn/quantitative-aptitude/percentage' && JSON.stringify(c1.countsFor) === '["SSC CGL"]', `not live: ${v.mode} ${c1 && c1.href} ${c1 && c1.countsFor}`);
  assert(v.subjects.every((s) => s.topics.every((t) => t.state === 'READY')), 'not live: no coming-soon topics');
  // an exam that is not one of the student's → the main exam
  v = await S.loadLearnIndex('ssc-gd');
  assert(v.exam.slug === 'ssc-cgl', `a foreign exam param → main exam (${v.exam.slug})`);
  // all lessons
  v = await S.loadLearnIndex('all');
  assert(v.mode === 'ALL' && v.chooseExamHref === null && v.exams.length === 2, `"all" for a student with exams: ${v.mode} ${v.chooseExamHref}`);
  // EMPTY
  ({ ctx, S } = load({ picks: ['ssc-gd'], courses: { 'ssc-gd': GD } }));
  v = await S.loadLearnIndex(null);
  assert(v.mode === 'EMPTY' && v.exam.title === 'SSC GD' && v.subjects.length === 0, `no lesson for a not-live exam: ${v.mode}`);
  // a failed exam read drops that exam only
  ({ ctx, S } = load({ picks: ['ssc-chsl', 'ssc-cgl'], courses: { 'ssc-cgl': CGL, 'ssc-chsl': CHSL }, failExam: 'ssc-chsl', live: [id(901)] }));
  v = await S.loadLearnIndex(null);
  assert(v.mode === 'COURSE' && v.exam.slug === 'ssc-cgl' && v.exams.length === 1, `failed read of one exam: ${v.mode} ${v.exams.map((e) => e.slug)}`);
  // Hindi medium in ALL mode
  ({ ctx, S } = load({ signedIn: false, language: 'hi' }));
  v = await S.loadLearnIndex(null);
  const hi = flat(v.subjects);
  assert(hi[0].href === '/hi/learn/quantitative-aptitude/percentage' && !hi[0].hindiSoon && hi[1].hindiSoon === true, `ALL + Hindi medium: ${hi.map((l) => `${l.href}:${l.hindiSoon}`)}`);
  return 'visitor / no exam / live / not live / empty / all / failed read / Hindi';
}

function renderList(client = SRC.client, props = {}) {
  STUBS['next/link'] = { __esModule: true, default: ({ href, children, ...p }) => require('react').createElement('a', { href, ...p }, children) };
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const C = loadTs('components/learning/learn-index-client.tsx', client);
  const M = loadTs('lib/learning/learn-index.ts');
  const CS = loadTs('lib/learning/course-structure.ts');
  const subjects = M.subjectsFromCourse(STRUCTURE(M, CS), { partial: false, language: 'hi', countsFor: new Map([[D1, ['SSC CHSL']]]) });
  return renderToStaticMarkup(React.createElement(C.LearnIndexClient, { subjects, allLessonsHref: '/learn?exam=all', ...props }));
}

function checkRender(client = SRC.client, page = SRC.page) {
  const html = renderList(client);
  assert(/data-learn-status="COMPLETED"[^>]*>Read</.test(html) && /data-learn-status="NOT_STARTED"[^>]*>Not started</.test(html), 'status badges Read / Not started');
  assert(/Counts for: SSC CHSL/.test(html) && /Hindi coming soon/.test(html), 'Counts for + Hindi coming soon tags');
  const soon = (html.match(/<li[^>]*data-learn-soon-topic=""[\s\S]*?<\/li>/g) || []);
  assert(soon.length === 1 && /Time and Work/.test(soon[0]) && /Lesson coming soon/.test(soon[0]) && />Practice 10</.test(soon[0]) && !/href="\/learn/.test(soon[0]), `coming-soon row: ${soon[0]}`);
  assert(!/Pro|lucide-lock/i.test(html.replace(/Practice|progress|Proportion/g, '')), 'Pro / lock markup in the list');
  const found = renderList(client, { initialQuery: 'successive' });
  assert(/data-learn-results=""/.test(found) && /Successive change/.test(found) && !/data-learn-topic=""/.test(found) && /href="\/learn\?exam=all&amp;q=successive"/.test(found), 'search results + Search all exams');
  assert(!/data-learn-search-all/.test(renderList(client, { initialQuery: 'successive', allLessonsHref: null })), '"Search all exams" only outside "all"');
  // page wiring (static)
  assert(/loadLearnIndex\(first\(sp\.exam\)\)/.test(page) && /view\.mode === "ALL" && view\.chooseExamHref &&/.test(page) && />\s*Choose exam\s*</.test(page), 'Choose exam card (ALL + no exam)');
  assert(/view\.mode === "PARTIAL"/.test(page) && /lessons are being written/.test(page) && /title=\{`No lessons for \$\{view\.exam\.title\} yet`\}/.test(page) && /See all lessons/.test(page), 'not live / empty states');
  assert(/view\.exams\.length >= 2/.test(page), 'exam picker only with 2 or more exams');
  return 'badges, tags, coming-soon rows, search, page states';
}

function checkLessonEnd(lesson = SRC.lesson, model = SRC.model) {
  const M = loadTs('lib/learning/learn-index.ts', model);
  assert(M.lessonEndPracticeLabel(10) === 'Practice 10 on this topic' && M.lessonEndPracticeLabel(3) === 'Practice 3 on this topic', 'lesson end label');
  const after = (lesson.match(/const after = \([\s\S]*?\n {2}\);/) || [])[0] || '';
  assert(/variant="primary"[^>]*data-testid="lesson-practice">\s*\{lessonEndPracticeLabel\(practice\.count\)\}/.test(after), 'lesson end: Practice N on this topic (primary)');
  assert(/<Link href=\{nb\.next\.href\}[^>]*data-testid="lesson-next-after">\s*Next lesson: \{nb\.next\.name\}/.test(after), 'lesson end: the next lesson link with its name');
  assert(!/practis(e|ed|ing)/i.test(after + SRC.client + SRC.page), 'one spelling (UX-FIX-1)');
  return 'Practice N on this topic + Next lesson: <name>';
}

function checkNav(nav = SRC.nav) {
  STUBS['@/lib/nav/visitor-nav'] = { LEARN_INDEX_READY: true };
  const N = loadTs('lib/nav/student-nav.ts', nav);
  delete STUBS['@/lib/nav/visitor-nav'];
  const L = loadTs('content/nav/labels.ts');
  const items = N.studentItems(L.NAV_EN, { practice: true, payments: false, paywall: false }).map((i) => i.key).join(',');
  assert(items === 'home,practice,mocks,learn,currentAffairs,mistakeVault', `sidebar: ${items}`);
  const bar = N.bottomItems(L.NAV_EN, { practice: true, payments: false, paywall: false });
  assert(bar.tabs.map((i) => i.key).join(',') === 'home,practice,mocks,learn' && (bar.sheet || []).map((i) => i.key).join(',') === 'currentAffairs,mistakeVault', `bar: ${bar.tabs.map((i) => i.key)} | sheet ${(bar.sheet || []).map((i) => i.key)}`);
  for (const p of ['/learn', '/learn/quantitative-aptitude/percentage', '/hi/learn/quantitative-aptitude/percentage']) assert(N.activeStudentKey(p) === 'learn', `Learn active on ${p}`);
  assert(N.activeStudentKey('/learning') !== 'learn' && N.activeStudentKey('/hi') !== 'learn', 'no prefix bleed');
  assert(/bar\.sheet\.map/.test(SRC.shell) && !/data-more-menu/.test(SRC.shell), 'the shell renders Current Affairs + Mistake Vault in the avatar sheet (no More)');
  return 'Today · Practice · Mocks · Learn; sheet CA + Vault';
}

function checkHomeMock(dash = SRC.dash, nav = SRC.nav) {
  // Today is a page of the student shell (app/(site)), so the Mocks tab / item is on it; no flag hides Today itself
  assert(fs.existsSync(path.join(ROOT, 'app/(site)/dashboard/page.tsx')) && !/isProEnabled\(\) &&[^\n]*<TodayHeader|notFound\(\)/.test(dash), 'Today behind a flag');
  STUBS['@/lib/nav/visitor-nav'] = { LEARN_INDEX_READY: true };
  const N = loadTs('lib/nav/student-nav.ts', nav);
  delete STUBS['@/lib/nav/visitor-nav'];
  const L = loadTs('content/nav/labels.ts');
  for (const f of [{ practice: true, payments: false, paywall: false }, { practice: false, payments: true, paywall: true }]) {
    const m = N.bottomItems(L.NAV_EN, f).tabs.find((i) => i.key === 'mocks');
    assert(m && m.href === '/mock-tests', 'the phone bar keeps a Mocks tab to /mock-tests whatever the flags');
    const side = N.studentItems(L.NAV_EN, f).find((i) => i.key === 'mocks');
    assert(side && side.href === '/mock-tests', 'the sidebar keeps a Mocks item to /mock-tests whatever the flags');
  }
  return 'the Mocks tab (phone) + Mocks item (sidebar), both /mock-tests, on Today too';
}

// ------------------------------------------------------------------------------------------------ run
(async () => {
  await test('L2-01 status words: Read / In progress / Not started only', () => checkStatus());
  await test('L2-02 all lessons free: no lock, no Pro tag, no access read', () => checkFree());
  await test('L2-03 topics: coming-soon kept (live), dropped (not live), CA not a lesson', () => checkTopics());
  await test('L2-04 Hindi medium: Hindi lesson or English + "Hindi coming soon"', () => checkHindi());
  await test('L2-05 "Counts for": the student\'s own other exams only', () => checkCountsFor());
  await test('L2-06 search over loaded lessons: title + topic', () => checkSearch());
  await test('L2-07 "Choose exam" target follows the /settings/exams route', () => checkChooseExam());
  await test('L2-08 loader modes against recording mocks', () => checkLoader());
  await test('L2-09 page + list render', () => checkRender());
  await test('L2-10 lesson end: Practice N on this topic + next lesson', () => checkLessonEnd());
  await test('L2-11 nav: Today · Practice · Mocks · Learn, no More', () => checkNav());
  await test('L2-12 Home keeps a one-tap mocks entry for every student', () => checkHomeMock());
  await test('L2-13 negative controls: each broken variant is caught', async () => {
    const controls = [
      ['old status word "Done"', () => checkStatus(mut(SRC.model, 'COMPLETED: "Read"', 'COMPLETED: "Done"'))],
      ['a Pro badge on a lesson', () => checkFree(SRC.model, mut(SRC.client, '<StatusBadge status={lesson.status} />', '<StatusBadge status={lesson.status} />\n        <Badge tone="pro" />'))],
      ['the loader reads lesson access', () => checkFree(SRC.model, SRC.client, SRC.page, SRC.service + '\nimport { accessMany } from "@/lib/access/policy";\n')],
      ['not live keeps coming-soon topics', () => checkTopics(mut(SRC.model, '      if (opts.partial && t.state !== "READY") continue;\n', ''))],
      ['a current-affairs topic listed', () => checkTopics(mut(SRC.model, '      if (t.state === "CURRENT_AFFAIRS") continue;\n', ''))],
      ['Hindi coming soon never shown', () => checkHindi(mut(SRC.model, '  return { href, hindiSoon: true };', '  return { href, hindiSoon: false };'))],
      ['the Hindi link ignored', () => checkHindi(mut(SRC.model, '  if (hiAvailable && href.startsWith("/learn/")) return { href: `/hi${href}`, hindiSoon: false };\n', ''))],
      ['Counts for the current exam', () => checkCountsFor(mut(SRC.model, '    if (o.slug === current) continue;\n', ''))],
      ['search ignores the topic name', () => checkSearch(mut(SRC.model, 'const hay = norm(`${l.title} ${l.topic}`);', 'const hay = norm(l.title);'))],
      ['Choose exam constant out of step with the route', () => checkChooseExam(mut(SRC.model, 'export const SETTINGS_EXAMS_READY = true;', 'export const SETTINGS_EXAMS_READY = false;'))],
      ['Choose exam to a 404 while onboarding is off', () => checkChooseExam(mut(SRC.model, 'if (settingsReady && onboardingEnabled) return', 'if (settingsReady) return'))],
      ['test content listed', () => checkLoader(mut(SRC.service, '.filter((f) => f.is_test_content === false)', '.filter(() => true)'))],
      ['Choose exam shown to a student with an exam', () => checkLoader(mut(SRC.service, 'chooseExamHref: slugs.length ? null : chooseExamHref(', 'chooseExamHref: chooseExamHref('))],
      ['course context on a course that is not live', () => checkLoader(mut(SRC.service, 'const query = live ? `?${', 'const query = true ? `?${'))],
      ['one failed exam read breaks the page', () => checkLoader(mut(SRC.service, 'slugs.map((s) => learnCourseData(s).catch(() => null))', 'slugs.map((s) => learnCourseData(s))'))],
      ['coming-soon row links a lesson', () => checkRender(mut(SRC.client, '<span className="min-w-0 flex-1 text-body text-fg-secondary">{t.title}</span>', '<a href="/learn/x" className="min-w-0 flex-1 text-body text-fg-secondary">{t.title}</a>'))],
      ['Choose exam card always shown', () => checkRender(SRC.client, mut(SRC.page, 'view.mode === "ALL" && view.chooseExamHref &&', 'view.chooseExamHref !== undefined &&'))],
      ['lesson end back to "Practice N questions"', () => checkLessonEnd(mut(SRC.lesson, '{lessonEndPracticeLabel(practice.count)}', '{practice.label}'))],
      ['lesson end without the next lesson name', () => checkLessonEnd(mut(SRC.lesson, 'Next lesson: {nb.next.name} →', 'Next lesson'))],
      ['Learn back right after Today in the sidebar', () => checkNav(mut(mut(SRC.nav, '  if (learnReady) items.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });\n', ''), '  if (f.practice) items.push(', '  if (learnReady) items.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });\n  if (f.practice) items.push('))],
      ['a More sheet back in the shell', () => { SRC.shell = SRC.shell.replace('{bar.sheet.map(', '{bar.more.map('); try { return checkNav(); } finally { SRC.shell = SRC.shell.replace('{bar.more.map(', '{bar.sheet.map('); } }],
      ['Today behind a flag', () => checkHomeMock(mut(SRC.dash, '  const supabase = await createServerSupabaseClient();', '  if (!isProEnabled()) notFound();\n  const supabase = await createServerSupabaseClient();'))],
      ['sidebar Mocks only with practice on', () => checkHomeMock(SRC.dash, mut(SRC.nav, '  items.push({ key: "mocks"', '  if (f.practice) items.push({ key: "mocks"'))],
      ['Mocks tab only with practice on', () => checkHomeMock(SRC.dash, mut(SRC.nav, '  tabs.push({ key: "mocks"', '  if (f.practice) tabs.push({ key: "mocks"'))],
      ['Learn not active on a lesson', () => checkNav(mut(SRC.nav, '(under("/learn") || under("/hi/learn"))', 'p === "/learn"'))],
    ];
    const missed = [];
    for (const [name, fn] of controls) {
      let caught = false;
      try {
        await fn();
      } catch (e) {
        caught = !/mutation does not apply/.test(String(e && e.message));
        if (!caught) missed.push(`${name} (${e.message})`);
        continue;
      }
      missed.push(name);
    }
    assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
    return `${controls.length}/${controls.length} caught`;
  });

  let failed = 0;
  for (const [ok, name, detail] of results) {
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? (ok ? ` — ${detail}` : `\n        ${detail}`) : ''}`);
  }
  console.log(`\nLEARN-CANONICAL-L2: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
