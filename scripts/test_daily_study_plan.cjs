#!/usr/bin/env node
/**
 * DAILY-STUDY-PLAN Phase 1 (owner decisions D1–D8, mockup approved 28 Dec 2026) — offline gate. Reads sources and runs the
 * pure rules (lib/study-plan/plan.ts), the server read model against an in-memory stand-in for the student's own rows
 * (lib/study-plan/server.ts, no network, no database) and renders the card / list components.
 *
 *   DSP-01 order (D3) and item count 3 / 4 / 5 for ≤ 30 / < 90 / ≥ 90 daily minutes; unset minutes → 60
 *   DSP-02 the plan's minutes never exceed the daily minutes (an item that does not fit is left out)
 *   DSP-03 exam distance: < 30 days revision + mocks first; < 7 days no NEW lesson; full mock every third day ≤ 30 days
 *          (anchored when it fits, else the Daily Mock); no exam date → none of these rules
 *   DSP-04 done detection per item type (D5) — real activity only; no manual tick anywhere
 *   DSP-05 India-time day boundaries in the server reads (IST midnight = 18:30 UTC; the Daily Mock counts the day it was
 *          started; the weekday key) — one second either side of midnight
 *   DSP-06 thin data / new student: diagnostic in the practice slot, no revise, the "gets smarter" note
 *   DSP-07 missed day: a lighter plan (¾ of the minutes, one item fewer, at least 3) with the welcome-back note; no streak
 *          popup on the dashboard or /plan (the streak-recovery popup lives on /wallet only)
 *   DSP-08 a read error, a read cut short or an unreadable onboarding state → no plan (kind "error"); Today (the dashboard)
 *          draws the plan only for kind "plan" and a SectionError for kind "error" (UI-1 D4 / D9); /plan shows its error state
 *   DSP-09 no hidden / QA topic: a topic the session cannot read never becomes the weak topic (no server-side name fill)
 *   DSP-10 no Pro wording in any plan text or plan component (Pro is off; D2: free for everyone)
 *   DSP-11 the next-step card is gone (files, imports, references); Today renders "Today's plan" (UI-1: its own rows, right
 *          after the header; no hero, no quick-action tiles — D7)
 *   DSP-12 the streak header says what counts today (a submitted mock) — D6
 *   DSP-13 /plan: own session guard before any read, listed in SIGNED_IN_ROUTES, side cards (days to exam, daily time →
 *          Settings → Study plan), no week strip (Phase 2), no migration / new table in this lane
 *   DSP-14 rendering: progress bar, done rows green with "(done)" for screen readers, 48 px Start targets, all-done state
 *   DSP-16 one primary action (owner, 28 Dec 2026): exactly one primary Start when any item is open (the first open
 *          item's), the rest secondary; none when all done
 *   DSP-15 one copy of the rules: only lib/study-plan/plan.ts holds them; Today and /plan both use the read model
 *          (UI-1 D4: Today draws its own rows — components/today/today-view.tsx — /plan keeps PlanBody)
 * Every rule check has a negative control: the rules source is mutated and the check must fail.
 * Run: node scripts/test_daily_study_plan.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');

let passed = 0;
let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
async function fires(label, fn) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`negative control did not fire: ${label}`);
}

// ---------------------------------------------------------------- loading TS / TSX with stubs and source overrides
const STUBS = {
  'server-only': {},
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
};
function loadTs(rel, { overrides = {}, stubs = {}, cache = new Map() } = {}) {
  if (cache.has(rel)) return cache.get(rel).exports;
  const file = path.join(ROOT, rel);
  const src = overrides[rel] ?? read(rel);
  const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  cache.set(rel, m);
  const all = { ...STUBS, ...stubs };
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(all, id)) return all[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      if (Object.prototype.hasOwnProperty.call(all, `@/${t}`)) return all[`@/${t}`];
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, { overrides, stubs, cache });
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const PLAN = 'lib/study-plan/plan.ts';
const planSrc = read(PLAN);
const loadPlan = (mutate) => loadTs(PLAN, { overrides: mutate ? { [PLAN]: mutate(planSrc) } : {} });
function mut(src, from, to) {
  if (!src.includes(from)) throw new Error(`mutation anchor missing: ${from}`);
  return src.replace(from, to);
}
const P0 = loadPlan();

// ---------------------------------------------------------------- inputs
const TODAY = '2026-12-28';
function input(over = {}) {
  const base = {
    today: TODAY,
    dailyMinutes: 60,
    exam: { slug: 'ssc-cgl', title: 'SSC CGL', daysToExam: 64 },
    history: { activeBeforeToday: true, activeYesterday: true, activeBeforeYesterday: true },
    revise: { dueNow: 6, reviewedToday: 0, cap: 60 },
    weakTopic: { id: 'T1', name: 'Time and Work', openMistakes: 4 },
    practice: { topicAnswersToday: 0, diagnosticAnswersToday: 0 },
    lesson: { name: 'Sentence improvement', href: '/learn/english/sentence-improvement?course=ssc-cgl', started: true, first: false },
    lessonToday: null,
    quiz: null,
    quizDoneToday: false,
    dailyMock: { id: 'DM1', title: 'Reasoning drill', minutes: 15, questions: 25 },
    dailyMockDoneToday: false,
    fullMock: { minutes: 60 },
    otherMockDoneToday: false,
  };
  const out = { ...base, ...over };
  for (const k of ['exam', 'history', 'revise', 'practice']) if (over[k]) out[k] = { ...base[k], ...over[k] };
  return out;
}
const kinds = (plan) => plan.items.map((i) => i.kind).join(',');
const QUIZ = { id: 'CA1', minutes: 8 };

// ================================================================ DSP-01 order + count
function checkOrderCount(P) {
  const p60 = P.buildTodayPlan(input({ quiz: QUIZ }));
  assert(kinds(p60) === 'revise,practice,lesson,quiz', `60 min: ${kinds(p60)}`);
  const p30 = P.buildTodayPlan(input({ dailyMinutes: 30, quiz: QUIZ, revise: { dueNow: 3, cap: 30 } }));
  assert(p30.items.length <= 3, `30 min → ≤ 3 items, got ${p30.items.length}`);
  const p120 = P.buildTodayPlan(input({ dailyMinutes: 120, quiz: QUIZ }));
  assert(kinds(p120) === 'revise,practice,lesson,quiz,daily-mock', `120 min: ${kinds(p120)}`);
  assert(P.itemCountFor(30) === 3 && P.itemCountFor(31) === 4 && P.itemCountFor(60) === 4 && P.itemCountFor(89) === 4 && P.itemCountFor(90) === 5, 'count table');
  const unset = P.buildTodayPlan(input({ dailyMinutes: null }));
  assert(unset.dailyMinutes === 60 && unset.dailyMinutesSet === false, 'unset → 60, flagged');
  return `60: ${kinds(p60)} · 120: ${kinds(p120)}`;
}
test('DSP-01 order (D3) and 3 / 4 / 5 items for ≤ 30 / < 90 / ≥ 90 minutes', async () => {
  const info = checkOrderCount(P0);
  await fires('order swapped (lesson before practice)', () => checkOrderCount(loadPlan((s) => mut(s, '["revise", "practice", "lesson", "quiz", "mock"]', '["revise", "lesson", "practice", "quiz", "mock"]'))));
  await fires('count table changed (≤ 30 → 4)', () => checkOrderCount(loadPlan((s) => mut(s, 'minutes <= 30 ? 3', 'minutes <= 30 ? 4'))));
  return info;
});

// ================================================================ DSP-02 minutes cap
function checkCap(P) {
  for (const m of [10, 15, 25, 30, 45, 60, 75, 90, 120, 600]) {
    for (const quiz of [null, QUIZ]) {
      for (const days of [null, 3, 12, 27, 64]) {
        const p = P.buildTodayPlan(input({ dailyMinutes: m, quiz, exam: { daysToExam: days }, revise: { dueNow: 40, cap: Math.min(50, Math.max(5, m)) } }));
        assert(p.totalMinutes <= m, `${m} min, exam ${days}: plan ${p.totalMinutes} min (${kinds(p)})`);
      }
    }
  }
  // the Daily Mock (15) does not fit after revise 12 + practice 15 + lesson 15 in 45 min → left out, the rest stays
  const p = P.buildTodayPlan(input({ dailyMinutes: 45, revise: { dueNow: 12, cap: 45 } }));
  assert(kinds(p) === 'revise,practice,lesson' && p.totalMinutes === 42, `45 min: ${kinds(p)} ${p.totalMinutes}`);
  return '10 … 600 min × exam distances: never over';
}
test('DSP-02 total estimated minutes stay within the daily minutes', async () => {
  const info = checkCap(P0);
  await fires('the minutes check removed', () => checkCap(loadPlan((s) => mut(s, '    if (used + it.minutes > budget) continue;\n', ''))));
  return info;
});

// ================================================================ DSP-03 exam distance
function checkExam(P) {
  // < 30 days: revision + mocks first
  const c = P.buildTodayPlan(input({ dailyMinutes: 90, quiz: QUIZ, exam: { daysToExam: 13 } }));
  assert(c.mode === 'close' && kinds(c) === 'revise,daily-mock,practice,quiz,lesson'.split(',').filter((k) => c.items.some((i) => i.kind === k)).join(','), `13 days: ${kinds(c)}`);
  assert(c.items[0].kind === 'revise' && c.items[1].kind === 'daily-mock', `13 days starts revise, mock: ${kinds(c)}`);
  assert(/revision and mocks first\./.test(c.note) && !/no new lessons/.test(c.note), `13 days note: ${c.note}`);
  // < 7 days: no NEW lesson; continuing one stays
  const n = P.buildTodayPlan(input({ dailyMinutes: 120, exam: { daysToExam: 5 }, lesson: { name: 'Number system', href: '/learn/x', started: false, first: true } }));
  assert(!n.items.some((i) => i.kind === 'lesson') && /no new lessons/.test(n.note), `5 days, new lesson: ${kinds(n)} / ${n.note}`);
  const k = P.buildTodayPlan(input({ dailyMinutes: 120, exam: { daysToExam: 5 } }));
  assert(k.items.some((i) => i.kind === 'lesson' && /^Continue lesson/.test(i.title)), `5 days, continuing: ${kinds(k)}`);
  // full mock every third day ≤ 30 days, anchored when it fits
  const f = P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 12 }, revise: { dueNow: 14, cap: 50 } }));
  assert(f.items.some((i) => i.kind === 'full-mock') && !f.items.some((i) => i.kind === 'daily-mock') && f.totalMinutes <= 90, `12 days (full-mock day): ${kinds(f)} ${f.totalMinutes}`);
  assert(kinds(f).startsWith('revise,full-mock'), `full-mock day order: ${kinds(f)}`);
  const f30 = P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 30 } }));
  assert(f30.mode !== 'close' && f30.items.some((i) => i.kind === 'full-mock'), `30 days: full mock, not close (${f30.mode} ${kinds(f30)})`);
  const d11 = P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 11 } }));
  assert(!d11.items.some((i) => i.kind === 'full-mock') && d11.items.some((i) => i.kind === 'daily-mock'), `11 days: the Daily Mock (${kinds(d11)})`);
  const tight = P.buildTodayPlan(input({ dailyMinutes: 45, exam: { daysToExam: 12 } }));
  assert(!tight.items.some((i) => i.kind === 'full-mock'), `a 60-min full mock never in a 45-min plan (${kinds(tight)})`);
  // no exam date → no exam rules
  const none = P.buildTodayPlan(input({ dailyMinutes: 120, quiz: QUIZ, exam: { daysToExam: null } }));
  assert(none.mode === 'normal' && kinds(none) === 'revise,practice,lesson,quiz,daily-mock' && none.note === null, `no date: ${none.mode} ${kinds(none)}`);
  assert(P.isFullMockDay(0) && P.isFullMockDay(30) && !P.isFullMockDay(31) && !P.isFullMockDay(29) && !P.isFullMockDay(null), 'full-mock days');
  // days to exam: official window start wins; a started window → 0; own date otherwise; past → null
  assert(P.daysToExam(TODAY, { start: '2027-03-02', end: null }, '2027-01-10') === 64, 'official wins');
  assert(P.daysToExam(TODAY, { start: '2026-12-20', end: '2027-01-05' }, null) === 0, 'window running → 0');
  assert(P.daysToExam(TODAY, null, '2027-01-09') === 12 && P.daysToExam(TODAY, null, '2026-12-01') === null && P.daysToExam(TODAY, null, null) === null, 'own / past / none');
  return '13 d close · 5 d no new lesson · 12 d full mock · 30 d full mock · none';
}
test('DSP-03 exam distance: < 30 days revision + mocks first; < 7 no new lessons; full mock every third day ≤ 30', async () => {
  const info = checkExam(P0);
  await fires('close threshold moved to 7', () => checkExam(loadPlan((s) => mut(s, 'export const CLOSE_DAYS = 30;', 'export const CLOSE_DAYS = 7;'))));
  await fires('new lessons allowed < 7 days', () => checkExam(loadPlan((s) => mut(s, '!(days !== null && days >= 0 && days < NO_NEW_LESSON_DAYS && !input.lesson.started)', 'true'))));
  await fires('full mock every day', () => checkExam(loadPlan((s) => mut(s, 'days % FULL_MOCK_EVERY === 0', 'true'))));
  await fires('the full mock ignores the minutes', () => checkExam(loadPlan((s) => mut(mut(s, '&& input.fullMock.minutes <= daily', ''), 'if (anchor && anchor.minutes <= budget) {', 'if (anchor) {'))));
  return info;
});

// ================================================================ DSP-04 done detection per type
function checkDone(P) {
  const find = (p, k) => p.items.find((i) => i.kind === k);
  const open = P.buildTodayPlan(input({ dailyMinutes: 120, quiz: QUIZ }));
  assert(open.items.every((i) => !i.done) && open.doneCount === 0, 'nothing done without activity');
  // revise: done when nothing is due any more, or a full session was answered; due left → open
  assert(find(P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 } })), 'revise').done, 'revise: all due answered');
  assert(find(P.buildTodayPlan(input({ revise: { dueNow: 30, reviewedToday: 60, cap: 60 } })), 'revise').done, 'revise: a full session');
  assert(!find(P.buildTodayPlan(input({ revise: { dueNow: 4, reviewedToday: 2, cap: 60 } })), 'revise').done, 'revise: still due');
  assert(!P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 0, cap: 60 } })).items.some((i) => i.kind === 'revise'), 'revise: nothing due, nothing answered → no item');
  // practice: a full set of topic practice today
  assert(find(P.buildTodayPlan(input({ practice: { topicAnswersToday: 10 } })), 'practice').done, 'practice: 10 answered');
  assert(!find(P.buildTodayPlan(input({ practice: { topicAnswersToday: 9 } })), 'practice').done, 'practice: 9 answered → open');
  assert(!find(P.buildTodayPlan(input({ practice: { topicAnswersToday: 0, diagnosticAnswersToday: 10 } })), 'practice').done, 'practice: diagnostic answers do not tick topic practice');
  // diagnostic (new student)
  const nw = { history: { activeBeforeToday: false, activeYesterday: false, activeBeforeYesterday: false } };
  assert(find(P.buildTodayPlan(input({ ...nw, practice: { diagnosticAnswersToday: 10 } })), 'diagnostic').done, 'diagnostic: 10 answered');
  assert(!find(P.buildTodayPlan(input({ ...nw, practice: { diagnosticAnswersToday: 9 } })), 'diagnostic').done, 'diagnostic: 9 → open');
  // lesson: read today
  const l = find(P.buildTodayPlan(input({ lessonToday: { name: 'Percentage' } })), 'lesson');
  assert(l.done && l.title === 'Lesson: Percentage', `lesson: ${l.title}`);
  // quiz / daily mock / full mock
  assert(find(P.buildTodayPlan(input({ dailyMinutes: 120, quiz: QUIZ, quizDoneToday: true })), 'quiz').done, 'quiz');
  assert(find(P.buildTodayPlan(input({ dailyMinutes: 120, dailyMockDoneToday: true })), 'daily-mock').done, 'daily mock');
  assert(find(P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 12 }, otherMockDoneToday: true })), 'full-mock').done, 'full mock');
  assert(!find(P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 12 }, dailyMockDoneToday: true })), 'full-mock').done, 'the Daily Mock does not tick the full mock');
  const all = P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 }, practice: { topicAnswersToday: 10 }, lessonToday: { name: 'Percentage' }, dailyMockDoneToday: true, dailyMinutes: 60 }));
  assert(all.allDone && all.summary === 'All done for today', `all done: ${all.summary}`);
  const half = P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 }, practice: { topicAnswersToday: 10 } }));
  assert(/^2 of \d done · about \d+ min left$/.test(half.summary), `progress summary: ${half.summary}`);
  return '7 item types';
}
test('DSP-04 done detection per item type (D5: real activity only)', async () => {
  const info = checkDone(P0);
  await fires('practice ticks on any answer', () => checkDone(loadPlan((s) => mut(s, 'input.practice.topicAnswersToday >= n', 'input.practice.topicAnswersToday > 0'))));
  await fires('revise ticks on one answer', () => checkDone(loadPlan((s) => mut(s, 'dueNow === 0 || reviewedToday >= cap', 'reviewedToday > 0'))));
  await fires('the full mock ticks on the Daily Mock', () => checkDone(loadPlan((s) => mut(s, 'done: input.otherMockDoneToday,', 'done: input.otherMockDoneToday || input.dailyMockDoneToday,'))));
  // no manual tick: no checkbox, no client state, no write in the plan files
  for (const f of ['lib/study-plan/plan.ts', 'lib/study-plan/server.ts', 'components/study-plan/plan-list.tsx', 'components/today/today-view.tsx', 'app/(site)/plan/page.tsx']) {
    const s = code(read(f));
    assert(!/type="checkbox"|"use client"|useState|onClick|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\("fn_(?!get_my_onboarding)/.test(s), `${f}: a manual tick / client state / write`);
  }
  return info;
});

// ================================================================ server read model against in-memory own rows
function get(row, col) {
  return col.split('.').reduce((o, k) => (o === null || o === undefined ? o : Array.isArray(o) ? o[0]?.[k] : o[k]), row);
}
function makeDb(tables, { errors = {}, rpc = {} } = {}) {
  const calls = [];
  const exec = (q) => {
    calls.push(q);
    if (q.rpc) return Object.prototype.hasOwnProperty.call(rpc, q.rpc) ? { data: rpc[q.rpc], error: null } : { data: null, error: { code: 'PGRST202' } };
    const errFn = errors[q.table];
    if (errFn && errFn(q)) return { data: null, error: { code: 'XX000', message: 'injected' }, count: null };
    let rows = (tables[q.table] || []).slice();
    for (const [op, col, v] of q.filters) {
      rows = rows.filter((r) => {
        const x = get(r, col);
        if (op === 'eq') return x === v;
        if (op === 'gte') return x !== null && x !== undefined && x >= v;
        if (op === 'lt') return x !== null && x !== undefined && x < v;
        if (op === 'in') return v.includes(x);
        if (op === 'notnull') return x !== null && x !== undefined;
        if (op === 'like') return typeof x === 'string' && new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`).test(x);
        throw new Error(`filter ${op} not modelled`);
      });
    }
    if (q.order) rows.sort((a, b) => (a[q.order.col] < b[q.order.col] ? -1 : a[q.order.col] > b[q.order.col] ? 1 : 0) * (q.order.asc ? 1 : -1));
    const total = rows.length;
    if (q.limit !== null) rows = rows.slice(0, q.limit);
    const count = q.opts && q.opts.count === 'exact' ? total : null;
    if (q.opts && q.opts.head) return { data: null, error: null, count };
    if (q.single) return { data: rows[0] ?? null, error: null, count };
    return { data: rows, error: null, count };
  };
  const from = (table) => {
    const q = { table, filters: [], opts: null, order: null, limit: null, single: false };
    const b = {
      select(s, o) { q.select = s; q.opts = o || null; return b; },
      eq(c, v) { q.filters.push(['eq', c, v]); return b; },
      gte(c, v) { q.filters.push(['gte', c, v]); return b; },
      lt(c, v) { q.filters.push(['lt', c, v]); return b; },
      in(c, v) { q.filters.push(['in', c, v]); return b; },
      like(c, v) { q.filters.push(['like', c, v]); return b; },
      not(c, op, v) { if (op === 'is' && v === null) q.filters.push(['notnull', c]); else throw new Error('not() form not modelled'); return b; },
      order(c, o) { q.order = { col: c, asc: !o || o.ascending !== false }; return b; },
      limit(n) { q.limit = n; return b; },
      maybeSingle() { q.single = true; return b; },
      then(res, rej) { return Promise.resolve().then(() => exec(q)).then(res, rej); },
    };
    return b;
  };
  return { from, rpc: (fn, args) => ({ then: (res, rej) => Promise.resolve().then(() => exec({ rpc: fn, args, filters: [] })).then(res, rej) }), calls };
}
const UID = '00000000-0000-4000-8000-000000000001';
const EXAM = '00000000-0000-4000-8000-000000000101';
// now = 28 Dec 2026, 10:30 India time → today 2026-12-28 (Monday); IST midnight = 2026-12-27T18:30:00Z
const NOW = new Date('2026-12-28T05:00:00Z');
function world(over = {}) {
  const t = {
    exams: [{ id: EXAM, slug: 'ssc-cgl', title: 'SSC CGL', is_active: true }],
    user_mistake_vault: [
      // due today (due 28 Dec IST), one answered today, one time-sensitive (never due), one QA topic (hidden)
      { id: 'v1', user_id: UID, topic_id: 'T-PCT', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 2, ml_due_at: '2026-12-27T18:30:00Z', ml_last_reviewed_at: '2026-12-26T10:00:00Z', first_mistake_at: '2026-12-10T10:00:00Z', questions: { time_sensitive: false } },
      { id: 'v2', user_id: UID, topic_id: 'T-PCT', lifecycle_status: 'REVISITING', total_mistakes_count: 1, ml_due_at: '2026-12-25T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-12T10:00:00Z', questions: { time_sensitive: false } },
      { id: 'v3', user_id: UID, topic_id: 'T-TW', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 1, ml_due_at: '2026-12-30T18:30:00Z', ml_last_reviewed_at: '2026-12-27T18:30:00Z', first_mistake_at: '2026-12-20T10:00:00Z', questions: { time_sensitive: false } },
      { id: 'v4', user_id: UID, topic_id: 'T-TW', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 1, ml_due_at: '2026-12-20T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-20T10:00:00Z', questions: { time_sensitive: true } },
      { id: 'v5', user_id: UID, topic_id: 'T-QA', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 5, ml_due_at: '2026-12-30T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-20T10:00:00Z', questions: { time_sensitive: false } },
      { id: 'v6', user_id: UID, topic_id: 'T-QA', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 1, ml_due_at: '2026-12-30T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-20T10:00:00Z', questions: { time_sensitive: false } },
      { id: 'v7', user_id: UID, topic_id: 'T-QA', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 1, ml_due_at: '2026-12-30T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-20T10:00:00Z', questions: { time_sensitive: false } },
    ],
    practice_answers: [
      { id: 'p1', user_id: UID, mode: 'TOPIC', answered_at: '2026-12-27T18:29:59Z' }, // 23:59:59 yesterday (IST)
      { id: 'p2', user_id: UID, mode: 'TOPIC', answered_at: '2026-12-20T10:00:00Z' },
    ],
    test_attempts: [
      // today's Daily Mock (DM-MON) started 00:01 IST today → done; the quiz submitted yesterday 23:59 IST → not today
      { id: 'a1', user_id: UID, mock_test_id: 'DM-MON', started_at: '2026-12-27T18:31:00Z', submitted_at: '2026-12-27T18:50:00Z' },
      { id: 'a2', user_id: UID, mock_test_id: 'CA-TODAY', started_at: '2026-12-27T18:20:00Z', submitted_at: '2026-12-27T18:29:59Z' },
      { id: 'a0', user_id: UID, mock_test_id: 'OLD', started_at: '2026-12-01T10:00:00Z', submitted_at: '2026-12-01T10:30:00Z' },
    ],
    user_lesson_progress: [{ user_id: UID, document_id: 'D1', status: 'READING', updated_at: '2026-12-26T10:00:00Z' }],
    exam_cycles: [{ exam_id: EXAM, status: 'active', cycle_year: 2027, created_at: '2026-01-01', exam_window_start: '2027-01-09', exam_window_end: null, dates_tentative: false }],
    exam_patterns: [{ duration_minutes: 60, is_active: true, exam_cycles: { exam_id: EXAM } }],
    // the session read: T-QA is a QA fixture topic → no row (RLS hides it)
    canonical_taxonomy_nodes: [{ id: 'T-PCT', name: 'Percentage' }, { id: 'T-TW', name: 'Time and Work' }],
    learning_documents: [{ id: 'D1', status: 'PUBLISHED', node: { name: 'Percentage', hierarchy_path: 'quantitative-aptitude.percentage' } }],
    ...over.tables,
  };
  const admin = {
    mock_templates: [
      { slug: 'ssc-cgl-daily-monday', exam_id: EXAM, is_active: true, mock_tests: [{ id: 'DM-MON', title: 'Reasoning drill', duration_minutes: 15, total_questions: 25, status: 'published', is_dynamic: false }] },
      { slug: 'ssc-cgl-daily-tuesday', exam_id: EXAM, is_active: true, mock_tests: [{ id: 'DM-TUE', title: 'Quant drill', duration_minutes: 20, total_questions: 25, status: 'published', is_dynamic: false }] },
    ],
    mock_tests: [
      { id: 'CA-TODAY', slug: 'ca-daily-2026-12-28', status: 'published', duration_minutes: 8 },
      { id: 'CA-OLD', slug: 'ca-daily-2026-12-27', status: 'published', duration_minutes: 8 },
    ],
    ...over.admin,
  };
  const onboarding = over.onboarding === undefined ? { completed_at: '2026-12-01', language: 'en', exam_slugs: ['ssc-cgl'], exam_ids: [EXAM], goal_exam_slugs: ['ssc-cgl'], daily_minutes: 90, own_exam_dates: {} } : over.onboarding;
  return { tables: t, admin, onboarding };
}
async function runServer(w, { errors = {}, adminErrors = {}, course = null, courseThrows = false, servable = { 'T-PCT': 30, 'T-TW': 12, 'T-QA': 40 }, now = NOW, overrides = {} } = {}) {
  const db = makeDb(w.tables, { errors, rpc: w.onboarding === null ? {} : { fn_get_my_onboarding: w.onboarding } });
  const adminDb = makeDb(w.admin, { errors: adminErrors });
  const servableCalls = [];
  const stubs = {
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => adminDb, createServerSupabaseClient: async () => db },
    '@/lib/practice/server': { servableTopicCounts: async (_sb, ids, exam) => { servableCalls.push({ ids, exam }); return new Map(ids.map((id) => [id, servable[id] ?? 0])); } },
    '@/services/learning/course.service': { ExamCourseService: { getCourse: async () => { if (courseThrows) throw new Error('COURSE_DATA_UNAVAILABLE'); return course; } } },
    // the real getOnboardingState's contract (lib/onboarding/server.ts): any rpc error → status null; fields as parsed there
    '@/lib/onboarding/server': { getOnboardingState: async (sb) => { const { data, error } = await sb.rpc('fn_get_my_onboarding'); if (error || !data) return { status: null, examSlugs: [], goalIds: [], goalSlugs: [], dailyMinutes: null, ownExamDates: {} }; return { status: { completed: Boolean(data.completed_at) }, examSlugs: data.exam_slugs || [], goalIds: data.exam_ids || [], goalSlugs: data.goal_exam_slugs || [], dailyMinutes: typeof data.daily_minutes === 'number' ? data.daily_minutes : null, ownExamDates: data.own_exam_dates || {} }; } },
  };
  const S = loadTs('lib/study-plan/server.ts', { stubs, overrides });
  const r = await S.loadTodayPlan(db, UID, now);
  return { r, db, adminDb, servableCalls, S };
}

test('DSP-05 India-time day boundaries in the server reads (one second either side of IST midnight)', async () => {
  const { r, db, adminDb, S } = await runServer(world());
  assert(r.kind === 'plan', `kind ${r.kind}`);
  const p = r.plan;
  assert(p.today === '2026-12-28', `today ${p.today}`);
  const f = (table, col, op) => db.calls.filter((c) => c.table === table).flatMap((c) => c.filters).filter(([o, c]) => o === op && c === col).map(([, , v]) => v);
  assert(f('user_mistake_vault', 'ml_due_at', 'lt').includes('2026-12-28T18:30:00.000Z'), `due before tomorrow's IST midnight: ${f('user_mistake_vault', 'ml_due_at', 'lt')}`);
  assert(f('user_mistake_vault', 'ml_last_reviewed_at', 'gte').includes('2026-12-27T18:30:00.000Z'), 'reviewed today from IST midnight');
  assert(f('practice_answers', 'answered_at', 'gte').includes('2026-12-27T18:30:00.000Z') && f('practice_answers', 'answered_at', 'gte').includes('2026-12-26T18:30:00.000Z'), 'practice today / yesterday from IST midnight');
  // results: due = v1 (due today at 00:00 IST) + v2 (overdue); v4 time-sensitive never due; v3 reviewed exactly at midnight → today
  const rev = p.items.find((i) => i.kind === 'revise');
  assert(rev && /2 mistakes due today/.test(rev.reason), `revise: ${rev && rev.reason}`);
  // p1 answered 23:59:59 yesterday → not today; the quiz submitted 23:59:59 yesterday → not done; the Daily Mock started 00:01 → done
  const quiz = p.items.find((i) => i.kind === 'quiz');
  assert(quiz && !quiz.done, 'quiz submitted 23:59:59 yesterday is not today');
  const dm = p.items.find((i) => i.kind === 'daily-mock');
  assert(!dm || dm.done, 'the Daily Mock started 00:01 today is done');
  // the Daily Mock is today's weekday template, the 10Q today's India date
  const tpl = adminDb.calls.find((c) => c.table === 'mock_templates');
  assert(tpl.filters.some(([o, c, v]) => o === 'like' && c === 'slug' && v === '%-daily-monday'), 'Monday template');
  assert(adminDb.calls.find((c) => c.table === 'mock_tests').filters.some(([o, c, v]) => o === 'eq' && c === 'slug' && v === 'ca-daily-2026-12-28'), "today's 10Q slug");
  assert(S.istWeekday('2026-12-28') === 'monday' && S.istWeekday('2027-01-03') === 'sunday', 'weekday key');
  // one second before IST midnight it is still the 27th; at midnight the 28th
  const before = await runServer(world(), { now: new Date('2026-12-27T18:29:59Z') });
  const at = await runServer(world(), { now: new Date('2026-12-27T18:30:00Z') });
  assert(before.r.plan.today === '2026-12-27' && at.r.plan.today === '2026-12-28', `boundary: ${before.r.plan.today} / ${at.r.plan.today}`);
  const quizBefore = before.r.plan.items.find((i) => i.kind === 'quiz');
  assert(quizBefore && quizBefore.href === '/mock-tests/CA-OLD' && !quizBefore.done, `on the 27th the 27th quiz is offered: ${quizBefore && quizBefore.href}`);
  // negative control: a UTC day instead of the India day
  await fires('UTC midnight used', async () => {
    const m = await runServer(world(), { overrides: { 'lib/study-plan/server.ts': mut(read('lib/study-plan/server.ts'), 'const tStart = istDayStart(today).toISOString();', 'const tStart = `${today}T00:00:00.000Z`;') } });
    const q = m.r.plan.items.find((i) => i.kind === 'quiz');
    assert(q && !q.done, 'quiz wrongly done');
    assert(m.db.calls.some((c) => c.filters.some(([o, col, v]) => o === 'gte' && col === 'ml_last_reviewed_at' && v === '2026-12-27T18:30:00.000Z')), 'today read from UTC midnight');
  });
  return `today ${p.today}: ${kinds(p)}`;
});

test('DSP-06 thin data / new student: diagnostic, no revise, the "gets smarter" note', async () => {
  const nw = { history: { activeBeforeToday: false, activeYesterday: false, activeBeforeYesterday: false }, revise: { dueNow: 0, reviewedToday: 0, cap: 60 }, weakTopic: null, quiz: QUIZ, lesson: { name: 'Number system', href: '/learn/x', started: false, first: true } };
  const check = (P) => {
    const p = P.buildTodayPlan(input(nw));
    assert(p.mode === 'new' && p.items.some((i) => i.kind === 'diagnostic') && !p.items.some((i) => i.kind === 'revise' || i.kind === 'practice'), `new: ${p.mode} ${kinds(p)}`);
    assert(/gets smarter/.test(p.note) && /^Your first plan · about \d+ min$/.test(p.summary), `new note / summary: ${p.note} / ${p.summary}`);
    const l = p.items.find((i) => i.kind === 'lesson');
    assert(l && l.title === 'Start: Number system' && l.reason === 'First lesson of your course', `first lesson: ${l && l.title}`);
    const d = p.items.find((i) => i.kind === 'diagnostic');
    assert(/mode=diagnostic/.test(d.href) && /exam=ssc-cgl/.test(d.href), `diagnostic link ${d.href}`);
  };
  check(P0);
  await fires('a new student gets the weak-topic slot', () => check(loadPlan((s) => mut(s, 'if (mode === "new" || !input.history.activeBeforeToday) {', 'if (false) {'))));
  // server: no activity before today → new (a mistake made TODAY does not make the student "not new" mid-day)
  const w = world({ tables: { user_mistake_vault: [], practice_answers: [], test_attempts: [{ id: 'x', user_id: UID, mock_test_id: 'DM-MON', started_at: '2026-12-28T03:00:00Z', submitted_at: '2026-12-28T03:20:00Z' }], user_lesson_progress: [], exam_cycles: [] } });
  const { r } = await runServer(w);
  assert(r.kind === 'plan' && r.plan.mode === 'new' && r.plan.items.find((i) => i.kind === 'daily-mock')?.done === true, `a mock submitted today keeps today's plan "new" and ticks: ${r.plan.mode} ${kinds(r.plan)}`);
  const w2 = world({ tables: { user_mistake_vault: [], practice_answers: [], test_attempts: [], user_lesson_progress: [], exam_cycles: [] } });
  const r2 = (await runServer(w2)).r;
  assert(r2.kind === 'plan' && r2.plan.mode === 'new' && r2.plan.items.some((i) => i.kind === 'diagnostic'), `thin data: ${r2.plan.mode} ${kinds(r2.plan)}`);
  return kinds(P0.buildTodayPlan(input(nw)));
});

test('DSP-07 missed day: lighter plan + welcome back; no streak popup on the dashboard or /plan', async () => {
  const m = { history: { activeBeforeToday: true, activeYesterday: false, activeBeforeYesterday: true }, quiz: QUIZ };
  const check = (P) => {
    const p = P.buildTodayPlan(input({ ...m, dailyMinutes: 60 }));
    const n = P.buildTodayPlan(input({ quiz: QUIZ, dailyMinutes: 60 }));
    assert(p.mode === 'missed' && /^Welcome back\./.test(p.note) && /^A shorter plan today/.test(p.summary), `missed: ${p.mode} ${p.note}`);
    assert(p.items.length === 3 && n.items.length === 4 && p.totalMinutes <= 45, `missed 60 min: ${p.items.length} items ${p.totalMinutes} min (normal ${n.items.length})`);
    const p30 = P.buildTodayPlan(input({ ...m, dailyMinutes: 30, revise: { dueNow: 5, cap: 30 } }));
    assert(p30.totalMinutes <= 20, `missed 30 min stays within ¾ (${p30.totalMinutes})`);
  };
  check(P0);
  await fires('missed day not lighter', () => check(loadPlan((s) => mut(s, 'const budget = mode === "missed"', 'const budget = false'))));
  for (const f of ['app/(site)/dashboard/page.tsx', 'app/(site)/plan/page.tsx', 'components/today/today-view.tsx', 'components/study-plan/plan-list.tsx']) assert(!/StreakRecoveryModal|streak-recovery/.test(read(f)), `${f}: streak popup`);
  // server: active the day before yesterday, nothing yesterday → missed
  const w = world({ tables: { practice_answers: [{ id: 'p', user_id: UID, mode: 'TOPIC', answered_at: '2026-12-25T10:00:00Z' }], test_attempts: [], user_lesson_progress: [], user_mistake_vault: world().tables.user_mistake_vault.map((v) => ({ ...v, ml_last_reviewed_at: null })), exam_cycles: [] } });
  const { r } = await runServer(w);
  assert(r.kind === 'plan' && r.plan.mode === 'missed', `server: ${r.plan.mode}`);
  return 'missed 60 min → 3 items ≤ 45 min';
});

test('DSP-08 read error / cut short / unreadable onboarding → no plan; the card only for a plan with items', async () => {
  const bad = [];
  for (const table of ['exams', 'user_mistake_vault', 'practice_answers', 'test_attempts', 'user_lesson_progress', 'exam_cycles', 'exam_patterns', 'canonical_taxonomy_nodes', 'learning_documents']) {
    const { r } = await runServer(world(), { errors: { [table]: () => true } });
    if (r.kind !== 'error') bad.push(table);
  }
  for (const table of ['mock_templates', 'mock_tests']) {
    const { r } = await runServer(world(), { adminErrors: { [table]: () => true } });
    if (r.kind !== 'error') bad.push(`admin ${table}`);
  }
  assert(!bad.length, `a failed read still gave a plan: ${bad.join(', ')}`);
  assert((await runServer(world(), { courseThrows: true })).r.kind === 'error', 'course read failure');
  assert((await runServer(world({ onboarding: null }))).r.kind === 'error', 'unreadable onboarding → error');
  assert((await runServer(world({ onboarding: { completed_at: '2026-12-01', exam_slugs: [], goal_exam_slugs: [] } }))).r.kind === 'no-exam', 'no main exam → no-exam');
  // cut short: more open mistakes than one read returns
  const many = Array.from({ length: 2001 }, (_, i) => ({ id: `m${i}`, user_id: UID, topic_id: 'T-PCT', lifecycle_status: 'UNRESOLVED', total_mistakes_count: 1, ml_due_at: '2026-12-30T18:30:00Z', ml_last_reviewed_at: null, first_mistake_at: '2026-12-01T10:00:00Z', questions: { time_sensitive: false } }));
  assert((await runServer(world({ tables: { user_mistake_vault: many } }))).r.kind === 'error', 'cut-short open mistakes → error');
  await fires('the cut-short check removed', async () => {
    const m = await runServer(world({ tables: { user_mistake_vault: many } }), { overrides: { 'lib/study-plan/server.ts': mut(read('lib/study-plan/server.ts'), 'if (count(openRes) > openRows.length) return { kind: "error" }; // cut short', '') } });
    assert(m.r.kind === 'error', 'cut short gave a plan');
  });
  // Today (UI-1 D4 / D9): the plan only for kind "plan" (an empty plan → its EmptyState inside PlanSection), a SectionError
  // for kind "error" — never a guessed plan; the next-step fallback is gone
  const dash = code(read('app/(site)/dashboard/page.tsx'));
  assert(/const plan = todayPlan\.kind === "plan" \? todayPlan : null;/.test(dash) && /\{plan && <PlanSection plan=\{plan\.plan\} \/>\}/.test(dash) && /\{todayPlan\.kind === "error" && <PlanError \/>\}/.test(dash), 'dashboard plan condition');
  const page = code(read('app/(site)/plan/page.tsx'));
  assert(/result\.kind !== "plan"/.test(page) && /We could not load your plan just now/.test(page) && /data-plan-state=\{result\.kind\}/.test(page), '/plan error state');
  return '9 session reads + 2 content reads + course + onboarding + cut short';
});

test('DSP-09 no hidden / QA topic is ever the weak topic', async () => {
  const check = (P) => {
    const open = new Map([['QA', 9], ['A', 2], ['B', 2]]);
    const names = new Map([['A', 'Averages'], ['B', 'Blood Relations']]);
    const t = P.pickWeakTopic(open, names, new Map([['QA', 50], ['A', 10], ['B', 10]]));
    assert(t && t.id === 'A' && t.name === 'Averages', `picked ${t && t.id}`);
    assert(!P.weakTopicCandidates(open, names).includes('QA'), 'QA topic sent to the servable check');
    assert(P.pickWeakTopic(new Map([['A', 2]]), names, new Map([['A', 0]])) === null, 'no servable questions → no topic');
  };
  check(P0);
  await fires('names not required', () => check(loadPlan((s) => mut(s, '.filter(([id, n]) => n > 0 && visibleNames.has(id) && (servable.get(id) ?? 0) > 0)', '.filter(([id, n]) => n > 0 && (servable.get(id) ?? 0) > 0)'))));
  // server: T-QA has the most open mistakes (3) but no session-visible name → Percentage (2) is chosen, never T-QA
  const { r, servableCalls } = await runServer(world());
  const pr = r.plan.items.find((i) => i.kind === 'practice');
  assert(pr && pr.title === 'Practice: Percentage' && !/T-QA/.test(pr.href), `weak topic: ${pr && pr.title}`);
  assert(servableCalls.every((c) => !c.ids.includes('T-QA') && c.exam === EXAM), 'QA topic reached the servable check');
  const srv = code(read('lib/study-plan/server.ts'));
  assert(!/hidden-node-names|nodesByIds|fillHiddenTopics/.test(srv), 'the plan fills hidden topic names from the server');
  return 'QA topic skipped (session + rules)';
});

// ================================================================ copy, structure, rendering
function allStatePlans(P) {
  const nw = { history: { activeBeforeToday: false, activeYesterday: false, activeBeforeYesterday: false }, revise: { dueNow: 0, cap: 60 }, weakTopic: null };
  return {
    normal: P.buildTodayPlan(input()),
    progress: P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 }, practice: { topicAnswersToday: 10 } })),
    alldone: P.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 }, practice: { topicAnswersToday: 10 }, lessonToday: { name: 'Percentage' }, dailyMockDoneToday: true })),
    new: P.buildTodayPlan(input({ ...nw, quiz: QUIZ, lesson: { name: 'Number system', href: '/learn/x', started: false, first: true } })),
    missed: P.buildTodayPlan(input({ history: { activeBeforeToday: true, activeYesterday: false, activeBeforeYesterday: true } })),
    close: P.buildTodayPlan(input({ dailyMinutes: 90, exam: { daysToExam: 12 }, revise: { dueNow: 14, cap: 50 } })),
  };
}
const PRO_RX = /\bPro\b|\bPRO\b|upgrade|premium|unlock|paywall|subscri/i;
test('DSP-10 no Pro wording in any plan text or plan component', async () => {
  const texts = Object.values(allStatePlans(P0)).flatMap((p) => [p.summary, p.note || '', ...p.items.flatMap((i) => [i.title, i.reason])]);
  const hit = texts.filter((t) => PRO_RX.test(t));
  assert(!hit.length, `Pro wording: ${hit.join(' | ')}`);
  for (const f of ['lib/study-plan/plan.ts', 'components/study-plan/plan-list.tsx', 'components/today/today-view.tsx', 'app/(site)/plan/page.tsx']) {
    const strings = (code(read(f)).match(/"[^"\n]*"|`[^`\n]*`|>[^<>{}\n]+</g) || []).join(' ');
    assert(!PRO_RX.test(strings), `${f}: Pro wording in a string`);
  }
  await fires('a Pro item text', () => {
    const P = loadPlan((s) => mut(s, '"Find your strong and weak topics"', '"Find your weak topics (Pro)"'));
    const t = Object.values(allStatePlans(P)).flatMap((p) => p.items.flatMap((i) => [i.title, i.reason]));
    assert(!t.some((x) => PRO_RX.test(x)), 'Pro');
  });
  return `${texts.length} texts`;
});

test('DSP-11 the next-step card is gone; "Today\'s plan" takes its place on the dashboard', () => {
  for (const f of ['components/learning/next-step-card.tsx', 'lib/learning/next-step.ts', 'services/learning/next-step.service.ts']) assert(!exists(f), `${f} still exists`);
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(e.name) && /NextStepCard|next-step-card|getNextStep|decideNextStep|learning\/next-step/.test(read(rel))) hits.push(rel);
    }
  };
  for (const d of ['app', 'components', 'lib', 'services']) walk(d);
  assert(!hits.length, `references left: ${hits.join(', ')}`);
  const dash = code(read('app/(site)/dashboard/page.tsx'));
  assert(/import \{[^}]*\bPlanSection\b[^}]*\} from "@\/components\/today\/today-view";/.test(dash) && /import \{ loadTodayPlan \} from "@\/lib\/study-plan\/server";/.test(dash), 'dashboard imports the plan');
  assert(!exists('components/study-plan/plan-card.tsx') && !/PlanCard|plan-card|hero-gradient|QuickActionCards/.test(dash), 'the old card / hero / quick actions are back');
  // UI-1 (mockup order): header → Today's plan → (Current Affairs) → Weak topics
  const iHead = dash.indexOf('<TodayHeader');
  const iPlan = dash.indexOf('<PlanSection');
  const iWeak = dash.indexOf('<WeakTopicsSection');
  assert(iHead > 0 && iPlan > iHead && iWeak > iPlan, 'plan position');
  return 'files removed, 0 references';
});

test('DSP-12 the streak header says what counts today (a submitted mock)', () => {
  // UI-1 D2: the streak is a chip on Today (components/today/today-view.tsx); it carries the same sentence (title + screen-reader text)
  const dash = read('app/(site)/dashboard/page.tsx') + read('components/today/today-view.tsx');
  assert(dash.includes('"Submit a mock each day to keep your streak."') && /title=\{STREAK_RULE\}/.test(dash) && /\$\{STREAK_RULE\}/.test(dash) && !/Practice a little every day/.test(dash), 'streak header text');
  // what counts today: only the mock submission records streak activity
  const g = code(read('services/gamification.service.ts'));
  assert((g.match(/p_action_type: "MOCK_TEST"/g) || []).length === 1 && !/p_action_type: "(PRACTICE_DRILL|STUDY_PLAN_TASKS|CA_QUIZ)"/.test(g), 'streak sources changed — the header text must follow');
  return 'header honest';
});

test('DSP-13 /plan: own guard before any read, a signed-in route, side cards, no week strip, no migration', () => {
  const page = code(read('app/(site)/plan/page.tsx'));
  const iGuard = page.indexOf('if (session.state === "none") redirect(loginRedirectPath("/plan"));');
  const iErr = page.indexOf('if (session.state === "error") return <SessionUnavailable />;');
  const iRead = page.indexOf('loadTodayPlan(');
  assert(iErr > 0 && iGuard > iErr && iRead > iGuard, 'guard order');
  assert(/robots: \{ index: false, follow: false \}/.test(page), 'noindex');
  const routes = read('lib/auth/signed-in-routes.ts');
  assert(/\{ route: "\/plan" \},/.test(routes), '/plan in SIGNED_IN_ROUTES');
  assert(/label="Days to exam"/.test(page) && /label="Daily study time"/.test(page) && /href="\/settings\/study-plan"/.test(page) && /Change in Settings → Study plan/.test(page), 'side cards');
  assert(!/This week|week strip|data-week/i.test(page), 'week strip is Phase 2');
  const changed = require('child_process').spawnSync('git', ['status', '--porcelain', '--', 'supabase/migrations'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  assert(!changed, `migrations touched: ${changed}`);
  assert(!/\.from\("(user_study_plans|study_plan_items|daily_study_recommendations|user_topic_mastery)"\)/.test(code(read('lib/study-plan/server.ts'))), 'Phase 2 tables read in Phase 1');
  return 'guard → read; listed; 2 side cards';
});

function renderAll(plans, overrides = {}) {
  // UI-1 D4: the dashboard card is gone; /plan renders PlanBody (components/study-plan/plan-list.tsx) — Today's own rows are
  // pinned by UI1-TODAY (one primary, all-done, SectionError)
  const L = loadTs('components/study-plan/plan-list.tsx', { overrides });
  return Object.fromEntries(Object.entries(plans).map(([k, p]) => [k, renderToStaticMarkup(React.createElement(L.PlanBody, { plan: p }))]));
}
test('DSP-14 rendering: progress bar, green done rows with "(done)", 48 px Start, all-done state', () => {
  const plans = allStatePlans(P0);
  const html = renderAll(plans);
  assert(/role="progressbar"[^>]*aria-valuenow="0"/.test(html.normal) && !/data-done="true"/.test(html.normal), 'normal: progress 0, no done row');
  assert((html.progress.match(/data-done="true"/g) || []).length === 2 && /bg-success-50/.test(html.progress) && /\(done\)/.test(html.progress), 'progress: 2 green done rows');
  assert(/data-plan-all-done=""/.test(html.alldone) && !/role="progressbar"/.test(html.alldone) && /Today(&#x27;|')s plan is done/.test(html.alldone), 'all done');
  assert(/data-plan-note=""/.test(html.new) && /data-plan-note=""/.test(html.missed) && /data-plan-note=""/.test(html.close) && !/data-plan-note/.test(html.normal), 'notes on new / missed / close only');
  const starts = html.normal.match(/<a [^>]*>Start<\/a>/g) || [];
  assert(starts.length === plans.normal.items.length && starts.every((a) => /\bh-12\b/.test(a) && /rounded-control/.test(a)), `48 px, 12 px-radius Start links: ${starts.length}`);
  assert(/link=\{\{ href: "\/plan", label: "Full plan →" \}\}/.test(read('components/today/today-view.tsx')), 'Today: the Full plan link');
  for (const [k, h] of Object.entries(html)) assert(!/type="checkbox"/.test(h), `${k}: a tick box`);
  const list = code(read('components/study-plan/plan-list.tsx'));
  assert(/rounded-card|rounded-control/.test(list) && !/rounded-(sm|md|lg|xl|2xl)\b|text-\[\d|shadow-(sm|md|lg)|transition-all|font-(extrabold|black)|dark:|(bg|text|border)-(slate|gray|blue|green|red|amber|violet)-\d/.test(list), 'v3 tokens only (no drift classes)');
  assert(/rounded-card/.test(read('app/(site)/plan/page.tsx')), '16 px card');
  return Object.keys(html).join(' · ');
});

/** DSP-16: per state, the primary / secondary Start links and which item carries the primary */
function checkOnePrimary(html, plans) {
  for (const [k, h] of Object.entries(html)) {
    const p = plans[k];
    const starts = h.match(/<a [^>]*>Start<\/a>/g) || [];
    const prim = starts.filter((a) => /data-start="primary"/.test(a) && /\bbg-brand\b/.test(a));
    const sec = starts.filter((a) => /data-start="secondary"/.test(a) && /border-line-control/.test(a) && !/\bbg-brand\b/.test(a));
    const open = p.items.filter((i) => !i.done);
    if (p.allDone || !open.length) {
      assert(prim.length === 0, `${k}: all done but ${prim.length} primary Start`);
      continue;
    }
    assert(prim.length === 1, `${k}: ${prim.length} primary Starts (want exactly 1)`);
    assert(sec.length === open.length - 1 && starts.length === open.length, `${k}: ${sec.length} secondary of ${open.length - 1}`);
    assert(prim[0].includes(`aria-label="Start: ${open[0].title.replace(/&/g, '&amp;')}"`), `${k}: the primary is not the first open item`);
  }
}
test('DSP-16 one primary action: exactly one primary Start (the first open item) when any is open, none when all done', async () => {
  const plans = allStatePlans(P0);
  // a plan whose FIRST item is done: the primary moves to the next open item
  plans.firstDone = P0.buildTodayPlan(input({ revise: { dueNow: 0, reviewedToday: 6, cap: 60 } }));
  assert(plans.firstDone.items[0].done && !plans.firstDone.items[1].done, 'fixture: first item done');
  checkOnePrimary(renderAll(plans), plans);
  const LIST = 'components/study-plan/plan-list.tsx';
  const src = read(LIST);
  await fires('every Start primary', () => checkOnePrimary(renderAll(plans, { [LIST]: mut(src, 'primary={i === first}', 'primary={true}') }), plans));
  await fires('the primary on item 1 even when it is done', () => checkOnePrimary(renderAll(plans, { [LIST]: mut(src, 'const first = plan.items.findIndex((it) => !it.done);', 'const first = 0;') }), plans));
  return `${Object.keys(plans).length} states: 1 primary each (0 all done)`;
});

test('DSP-15 one copy of the rules: buildTodayPlan in lib/study-plan/plan.ts only', () => {
  const users = [];
  const defs = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(e.name)) {
        const s = read(rel);
        if (/function buildTodayPlan\b|itemCountFor\s*=|function itemCountFor\b/.test(s)) defs.push(rel);
        if (/buildTodayPlan\(/.test(s)) users.push(rel);
      }
    }
  };
  for (const d of ['app', 'components', 'lib', 'services']) walk(d);
  assert(defs.join() === 'lib/study-plan/plan.ts', `rule definitions: ${defs.join(', ')}`);
  assert(users.every((u) => u === 'lib/study-plan/plan.ts' || u === 'lib/study-plan/server.ts'), `buildTodayPlan called outside the read model: ${users.join(', ')}`);
  assert(/loadTodayPlan\(/.test(read('app/(site)/dashboard/page.tsx')) && /loadTodayPlan\(/.test(read('app/(site)/plan/page.tsx')), 'Today and /plan share the read model');
  assert(/import type \{ PlanItem, TodayPlan \} from "@\/lib\/study-plan\/plan";/.test(read('components/today/today-view.tsx')) && /PlanBody/.test(read('app/(site)/plan/page.tsx')), 'Today draws the read model\'s plan; /plan keeps the list');
  return 'one definition; 2 surfaces';
});

(async () => {
  console.log('DAILY-STUDY-PLAN Phase 1 (offline)');
  for (const [name, fn] of queue) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.stack ? e.stack : e).slice(0, 2000)}`);
    }
  }
  console.log(`\nDAILY-STUDY-PLAN offline: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
