#!/usr/bin/env node
/**
 * UI0-COMPONENTS gate (UI-0 FOUNDATION, owner 31 Dec 2026) — offline unit tests of the shared student pieces, rendered
 * from source with react-dom/server (no build, no network, no DB). Rule for every piece: NO DATA → NOTHING RENDERED.
 *   CO-1 PrimaryButton / SecondaryButton: a link with an href, else a native button; 12 px radius (--radius-control =
 *        12px), >= 48 px tall; primary = Space Blue
 *   CO-2 RowList / Row / RowCard / SectionHead: dividers (not cards); an empty list renders nothing; a row without a title
 *        renders nothing; an href row is one link with a chevron
 *   CO-3 TopicRail: learned → practiced → mocked → revised → mastered in order; only KNOWN steps are drawn; no known step =
 *        nothing (today only "learned" has data, so steps 2–5 stay undrawn)
 *   CO-4 StatusChip: exactly the six words; Mastered = solid green + tick, Strong = light green, Weak = red tint; no status /
 *        an unknown word = nothing
 *   CO-5 FinishScreen + RewardRow: no number = nothing; ONE primary; the delta is coral only when it is a real improvement;
 *        a reward without its reason = nothing
 *   CO-6 EmptyState / SectionError: empty says WHEN content appears (no dashed box); the error is one section's line with
 *        a plain Retry link (role=status)
 *   CO-7 FocusFrame: one way out ("Close", 48 px), the page's <main id="main-content">
 *   CO-8 every piece is a server component (no "use client" = 0 client JS) and styles only through the one plain
 *        stylesheet student-ui.css with sui- classes (UI-CSS-MAP-WEIGHT, owner 2 Jan 2027: no CSS Module, so no class-name
 *        map ships as client JS); no literal class outside the sui- set
 *   CO-9 negative controls
 * Run: node scripts/test_ui0_components.cjs
 */
'use strict';
const { read, loadTs, render, h, runner, assert, mut, controls, walk } = require('./lib/ui0-harness.cjs');

const DIR = 'components/student';
const F = {
  buttons: `${DIR}/buttons.tsx`,
  rows: `${DIR}/row-list.tsx`,
  rail: `${DIR}/topic-rail.tsx`,
  chip: `${DIR}/status-chip.tsx`,
  finish: `${DIR}/finish-screen.tsx`,
  states: `${DIR}/states.tsx`,
  focus: `${DIR}/focus-frame.tsx`,
  css: `${DIR}/student-ui.css`,
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const R = runner('UI0-COMPONENTS — the shared student pieces (no data = nothing rendered)');
const load = (k, src) => loadTs(F[k], src ?? SRC[k], {}, src ? { [F[k]]: src } : {});
const SHEET_CLASSES = new Set([...SRC.css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.(sui-[\w-]+)/g)].map((m) => m[1]));
const rule = (css, cls) => {
  const m = css.match(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
};

// ------------------------------------------------------------------ CO-1
function checkButtons(src = SRC.buttons, css = SRC.css) {
  const B = load('buttons', src);
  const link = render(h(B.PrimaryButton, { href: '/practice' }, 'Start'));
  assert(/^<a href="\/practice" data-next-link="" class="sui-primary" data-student-button="primary">Start<\/a>$/.test(link), `primary link: ${link}`);
  const btn = render(h(B.PrimaryButton, { type: 'submit' }, 'Save'));
  assert(/^<button class="sui-primary" type="submit" data-student-button="primary">Save<\/button>$/.test(btn), `primary button: ${btn}`);
  assert(/class="sui-secondary"/.test(render(h(B.SecondaryButton, { href: '/x' }, 'Done'))), 'secondary class');
  const shared = (css.match(/\.sui-primary,\s*\n\.sui-secondary\s*\{([^}]*)\}/) || [])[1] || '';
  assert(/border-radius:\s*var\(--radius-control\)/.test(shared), 'buttons are not on the 12 px control radius token');
  assert(/--radius-control:\s*12px;/.test(read('app/globals.css')), '--radius-control is not 12px');
  assert(Number((shared.match(/min-height:\s*(\d+)px/) || [])[1]) >= 48, 'buttons under 48 px');
  assert(/background:\s*var\(--color-cl-blue\)/.test(rule(css, 'sui-primary')), 'primary is not Space Blue');
  return 'link / button; radius token 12 px; 48 px';
}
R.test('CO-1 PrimaryButton / SecondaryButton', () => checkButtons());

// ------------------------------------------------------------------ CO-2
function checkRows(src = SRC.rows, css = SRC.css) {
  const RL = load('rows', src);
  assert(render(h(RL.RowList, { label: 'x' })) === '', 'an empty RowList renders a frame');
  assert(render(h(RL.RowList, { label: 'x' }, null, false)) === '', 'a RowList of empty children renders a frame');
  assert(render(h(RL.Row, { title: '' })) === '', 'a Row without a title renders');
  const html = render(h(RL.RowList, { label: 'Weak topics' }, h(RL.Row, { key: 1, title: 'Time & Work', meta: 'Quant', href: '/learn/q/tw' }), h(RL.Row, { key: 2, title: 'Ages', end: h('span', null, 'x') })));
  assert((html.match(/<li class="sui-row" data-row="">/g) || []).length === 2, `rows: ${html}`);
  assert(/<a href="\/learn\/q\/tw" data-next-link="" class="sui-row-link">.*Time &amp; Work.*Quant.*›<\/span><\/a>/.test(html), 'href row is not one link with a chevron');
  assert(/<ul class="sui-rows" aria-label="Weak topics" data-row-list="">/.test(html), 'list markup');
  assert(/border-top:\s*1px solid var\(--color-cl-line\)/.test(rule(css, 'sui-row')) && !/border-radius|box-shadow/.test(rule(css, 'sui-row')), 'rows are not divider rows');
  assert(render(h(RL.RowCard, { title: '' })) === '', 'an empty RowCard renders');
  assert(/data-row-card=""/.test(render(h(RL.RowCard, { title: 'Revise 6 due mistakes' }))), 'RowCard');
  assert(/<h2 class="sui-section-title" id="w">Weak topics<\/h2>/.test(render(h(RL.SectionHead, { id: 'w', title: 'Weak topics' }))), 'SectionHead');
  return 'dividers; empty → nothing';
}
R.test('CO-2 RowList / Row / RowCard / SectionHead', () => checkRows());

// ------------------------------------------------------------------ CO-3
function checkRail(src = SRC.rail) {
  const TR = load('rail', src);
  assert(TR.RAIL_STEPS.join(',') === 'learned,practiced,mocked,revised,mastered', `steps ${TR.RAIL_STEPS}`);
  for (const steps of [null, undefined, {}, { learned: null, practiced: undefined }]) assert(render(h(TR.TopicRail, { steps })) === '', `no known step renders: ${JSON.stringify(steps)}`);
  const one = render(h(TR.TopicRail, { steps: { learned: true, practiced: null, mocked: null }, topic: 'Time & Work' }));
  assert((one.match(/data-step=/g) || []).length === 1 && /data-step="learned" data-done=""/.test(one), `only "learned" drawn: ${one}`);
  assert(/data-known="learned"/.test(one) && /Time &amp; Work\. Learned: done/.test(one), 'screen-reader text');
  const notYet = render(h(TR.TopicRail, { steps: { learned: false } }));
  assert(/data-step="learned"/.test(notYet) && !/data-done/.test(notYet), 'a known "not yet" step is drawn empty');
  const all = render(h(TR.TopicRail, { steps: { mastered: false, revised: true, mocked: true, practiced: true, learned: true } }));
  assert([...all.matchAll(/data-step="([a-z]+)"/g)].map((m) => m[1]).join(',') === 'learned,practiced,mocked,revised,mastered', 'order');
  return 'only known steps; none known → nothing';
}
R.test('CO-3 TopicRail: only known steps, in order', () => checkRail());

// ------------------------------------------------------------------ CO-4
const WORDS = { 'not-started': 'Not started', 'not-enough-data': 'Not enough data', weak: 'Weak', improving: 'Improving', strong: 'Strong', mastered: 'Mastered' };
function checkChip(src = SRC.chip, css = SRC.css) {
  const SC = load('chip', src);
  assert(SC.STATUSES.join(',') === Object.keys(WORDS).join(','), `statuses ${SC.STATUSES}`);
  for (const [k, w] of Object.entries(WORDS)) {
    const html = render(h(SC.StatusChip, { status: k }));
    assert(html.endsWith(`${w}</span>`) && html.includes(`data-status="${k}"`), `${k}: ${html}`);
  }
  for (const status of [null, undefined, '', 'excellent']) assert(render(h(SC.StatusChip, { status })) === '', `status ${JSON.stringify(status)} renders`);
  const m = render(h(SC.StatusChip, { status: 'mastered' }));
  assert(/class="sui-chip sui-chip-mastered"/.test(m) && /<svg class="sui-tick"/.test(m), 'Mastered without the solid class + tick');
  assert(!/<svg/.test(render(h(SC.StatusChip, { status: 'strong' }))), 'Strong has a tick');
  assert(/background:\s*var\(--color-cl-result-green\);/.test(rule(css, 'sui-chip-mastered')) && /color:\s*var\(--color-cl-white\)/.test(rule(css, 'sui-chip-mastered')), 'Mastered is not solid green');
  assert(/background:\s*var\(--color-cl-result-green-surface\)/.test(rule(css, 'sui-chip-strong')), 'Strong is not light green');
  assert(/background:\s*var\(--color-cl-red-tint\)/.test(rule(css, 'sui-chip-weak')), 'Weak is not the red tint');
  assert(!/timer-amber|coral/.test(css.slice(css.indexOf('.sui-chip'), css.indexOf('.sui-tick'))), 'a chip uses a fenced amber / coral token');
  return 'six words; Mastered solid + tick; Strong light';
}
R.test('CO-4 StatusChip: six words, Mastered solid green + tick', () => checkChip());

// ------------------------------------------------------------------ CO-5
function checkFinish(src = SRC.finish, css = SRC.css) {
  const FS = load('finish', src);
  const base = { primary: { href: '/practice?n=10', label: '10 more' }, secondary: { href: '/practice', label: 'Done' } };
  for (const value of [null, undefined, '']) assert(render(h(FS.FinishScreen, { ...base, value })) === '', `value ${JSON.stringify(value)} renders`);
  const html = render(h(FS.FinishScreen, { ...base, meta: 'Time & Work · 10 questions', value: '7 of 10', valueLabel: 'right', delta: { text: '+2 vs your last attempt', improved: true } }));
  assert(/<h1 class="sui-big" data-big-number="">7 of 10<span class="sui-big-label">right<\/span><\/h1>/.test(html), `big number: ${html}`);
  assert((html.match(/data-student-button="primary"/g) || []).length === 1, 'not exactly one primary');
  assert(/class="sui-delta sui-delta-up" data-delta="up"/.test(html), 'a real improvement is not coral');
  assert(/color:\s*var\(--color-cl-coral-text\)/.test(rule(css, 'sui-delta-up')), 'deltaUp is not coral text');
  const flat = render(h(FS.FinishScreen, { ...base, value: 5, delta: { text: 'Same as last time', improved: false } }));
  assert(/class="sui-delta" data-delta="flat"/.test(flat), 'a non-improvement is coloured');
  assert(!/data-reward-row/.test(flat), 'a reward row appears without being passed');
  assert(render(h(FS.RewardRow, { title: '+45 coins', reason: '' })) === '' && render(h(FS.RewardRow, { title: '', reason: 'x' })) === '', 'a reward without its reason renders');
  assert(/data-reward-row="".*\+10 coins.*Lesson done/.test(render(h(FS.RewardRow, { title: '+10 coins', reason: 'Lesson done' }))), 'RewardRow');
  return 'no value → nothing; one primary; coral only when improved';
}
R.test('CO-5 FinishScreen + RewardRow', () => checkFinish());

// ------------------------------------------------------------------ CO-6
function checkStates(src = SRC.states, css = SRC.css) {
  const S = load('states', src);
  assert(render(h(S.EmptyState, { title: 'No mistakes yet', when: '' })) === '', 'an empty state without "when" renders');
  const e = render(h(S.EmptyState, { title: 'No mistakes yet', when: 'Wrong answers from practice and mocks appear here.', action: { href: '/practice', label: 'Practice' } }));
  assert(/data-empty-state=""><h3 class="sui-empty-title">No mistakes yet<\/h3><p class="sui-empty-text">Wrong answers/.test(e) && /data-student-button="secondary"/.test(e) && !/data-student-button="primary"/.test(e), `empty: ${e}`);
  assert(!/dashed/.test(rule(css, 'sui-empty')), 'the empty state is a dashed box');
  assert(render(h(S.SectionError, { what: '', retryHref: '/x' })) === '' && render(h(S.SectionError, { what: 'weak topics', retryHref: '' })) === '', 'an error without its parts renders');
  const err = render(h(S.SectionError, { what: 'weak topics', retryHref: '/dashboard' }));
  assert(/^<p class="sui-section-error" role="status" data-section-error=""><span>Couldn’t load weak topics\.<\/span><a href="\/dashboard" data-next-link="" class="sui-retry">Retry<\/a><\/p>$/.test(err), `error: ${err}`);
  assert(Number((rule(css, 'sui-retry').match(/min-height:\s*(\d+)px/) || [])[1]) >= 48, 'Retry under 48 px');
  return 'empty says when; error = one line + Retry link';
}
R.test('CO-6 EmptyState / SectionError', () => checkStates());

// ------------------------------------------------------------------ CO-7
function checkFocus(src = SRC.focus, css = SRC.css) {
  const FF = load('focus', src);
  const html = render(h(FF.FocusFrame, { exitHref: '/practice', exitLabel: 'Close practice' }, h('p', null, 'Q1')));
  assert(/<header class="sui-focus-top"><a href="\/practice" data-next-link="" class="sui-exit" aria-label="Close practice" data-focus-exit="">/.test(html), `exit: ${html}`);
  assert(/<main id="main-content" tabindex="-1" class="sui-focus-main"><p>Q1<\/p><\/main>/.test(html), 'main landmark');
  assert(Number((rule(css, 'sui-exit').match(/min-height:\s*(\d+)px/) || [])[1]) >= 48, 'Close under 48 px');
  return 'Close + main';
}
R.test('CO-7 FocusFrame', () => checkFocus());

// ------------------------------------------------------------------ CO-8
function checkServerOnly(files = walk(DIR, /\.tsx$/), readFn = read) {
  assert(files.length >= 7, `only ${files.length} pieces`);
  for (const f of files) {
    const s = readFn(f);
    assert(!/^\s*["']use client["']/m.test(s), `${f}: client code (the pieces must add 0 client JS)`);
    // every class token a piece writes (className literals, template parts, quoted class values) is one of the sheet's sui- classes
    const code = s.replace(/\/\*[\s\S]*?\*\//g, '');
    const tokens = [...code.matchAll(/className="([^"]*)"|className=\{`([^`]*)`\}|"(sui-[^"]*)"/g)].flatMap((m) => (m[1] ?? m[2] ?? m[3]).replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter(Boolean));
    const stray = tokens.filter((t) => !SHEET_CLASSES.has(t));
    assert(!stray.length, `${f}: class ${stray.join(', ')} is not a sui- class of student-ui.css`);
    if (f.startsWith(`${DIR}/answer/`)) {
      // UI-3 folder exception (owner named OK 2 Jan 2027, backlog ANSWER-CSS-PLAIN): the shared answer player keeps its own
      // two modules (answer.module.css: question + options; player.module.css: feedback, progress, bar, review grid)
      assert(!/student-ui\.module\.css/.test(code), `${f}: back on the student-ui CSS Module`);
      assert(/from "\.\/(answer|player)\.module\.css"/.test(s), `${f}: not on its answer-player module`);
    } else {
      assert(!/\.module\.css["']/.test(code) && !/\bs\.[a-z][A-Za-z]*\b/.test(code), `${f}: back on a CSS Module`);
      assert(/^import "\.\/student-ui\.css";$/m.test(s) || /from "\.\/buttons"/.test(s), `${f}: not on the shared stylesheet`);
    }
  }
  return `${files.length} server pieces, sui- classes of the plain sheet only`;
}
R.test('CO-8 server components on the plain sui- stylesheet only', () => checkServerOnly());

// ------------------------------------------------------------------ CO-9
R.test('CO-9 negative controls', () =>
  controls([
    ['primary on an 8 px radius', () => checkButtons(SRC.buttons, mut(SRC.css, '  border-radius: var(--radius-control);\n  font: 600 14.5px', '  border-radius: 8px;\n  font: 600 14.5px'))],
    ['empty RowList frame', () => checkRows(mut(SRC.rows, '  if (!rows.length) return null;\n', ''))],
    ['rows as cards', () => checkRows(SRC.rows, mut(SRC.css, '  border-top: 1px solid var(--color-cl-line);\n}\n.sui-rows > .sui-row', '  border-top: 1px solid var(--color-cl-line);\n  border-radius: 14px;\n}\n.sui-rows > .sui-row'))],
    ['rail draws unknown steps', () => checkRail(mut(SRC.rail, 'const known = RAIL_STEPS.filter((k) => typeof steps[k] === "boolean");', 'const known = RAIL_STEPS.filter(() => true);'))],
    ['rail without data renders', () => checkRail(mut(SRC.rail, '  if (!steps) return null;\n', '  if (!steps) return <span />;\n'))],
    ['chip defaults to Weak', () => checkChip(mut(SRC.chip, '  if (!status || !(status in TEXT)) return null;', '  if (!status || !(status in TEXT)) status = "weak";'))],
    ['Mastered light green', () => checkChip(SRC.chip, mut(SRC.css, '.sui-chip-mastered {\n  background: var(--color-cl-result-green);', '.sui-chip-mastered {\n  background: var(--color-cl-result-green-surface);'))],
    ['Improving on the timer amber', () => checkChip(SRC.chip, mut(SRC.css, '.sui-chip-improving {\n  background: var(--color-cl-blue-tint);', '.sui-chip-improving {\n  background: var(--color-cl-timer-amber-tint);'))],
    ['finish screen invents a number', () => checkFinish(mut(SRC.finish, '  if (value === null || value === undefined || value === "") return null;\n', ''))],
    ['two primaries', () => checkFinish(mut(SRC.finish, '        {secondary ? <SecondaryButton href={secondary.href}>', '        {secondary ? <PrimaryButton href={secondary.href}>').replace('{secondary.label}</SecondaryButton>', '{secondary.label}</PrimaryButton>'))],
    ['coral for any delta', () => checkFinish(mut(SRC.finish, 'className={delta.improved ? "sui-delta sui-delta-up" : "sui-delta"}', 'className="sui-delta sui-delta-up"'))],
    ['reward without reason', () => checkFinish(mut(SRC.finish, '  if (!title || !reason) return null;', '  if (!title) return null;'))],
    ['dashed empty state', () => checkStates(SRC.states, mut(SRC.css, '.sui-empty {\n  display: flex;', '.sui-empty {\n  border: 1px dashed var(--color-cl-line);\n  display: flex;'))],
    ['empty state without "when"', () => checkStates(mut(SRC.states, '  if (!title || !when) return null;', '  if (!title) return null;'))],
    ['focus frame without main', () => checkFocus(mut(SRC.focus, '<main id="main-content" tabIndex={-1} className="sui-focus-main">', '<div className="sui-focus-main">').replace('</main>', '</div>'))],
    ['a client piece', () => checkServerOnly(undefined, (f) => (f.endsWith('states.tsx') ? `"use client";\n${read(f)}` : read(f)))],
    ['a class the sheet does not define', () => checkServerOnly(undefined, (f) => (f.endsWith('row-list.tsx') ? read(f).replace('className="sui-row-card"', 'className="sui-row-box"') : read(f)))],
    ['a piece back on the CSS Module', () => checkServerOnly(undefined, (f) => (f.endsWith('focus-frame.tsx') ? read(f).replace('import "./student-ui.css";', 'import s from "./student-ui' + '.module.css";').replace('className="sui-focus"', 'className={s.focus}') : read(f)))],
    ['a piece without the stylesheet', () => checkServerOnly(undefined, (f) => (f.endsWith('states.tsx') ? read(f).replace('import "./student-ui.css";\n', '').replace('import { SecondaryButton } from "./buttons";\n', '') : read(f)))],
    ['a literal class name', () => checkServerOnly(undefined, (f) => (f.endsWith('topic-rail.tsx') ? read(f).replace('className="sui-rail"', 'className="flex gap-1"') : read(f)))],
  ])
);

R.done('UI0-COMPONENTS');
