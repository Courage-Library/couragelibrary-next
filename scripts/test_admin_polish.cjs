#!/usr/bin/env node
/**
 * ADMIN-POLISH · Questions › Review polish (owner-approved mockup "Admin review polish", 27 Dec 2026) — offline gate.
 * No network, no DB. Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   AP-01 publish runner (the REAL publishOneByOne): one call per question with ONE id, one at a time; the counter moves only
 *         on a server answer; published = listed in the answer's done; every other refusal listed with its reason; the
 *         run stops at a sign-in / permission refusal or when no answer comes back; > 50 refused; a closed dialog sends
 *         nothing more
 *   AP-02 copy: singular / plural (Publish 1 approved question? · it / them · skipped), "Publish 50 of N approved",
 *         the keep-open sentence, the selection note
 *   AP-03 J / K cache: at most 5, oldest out first, dropped after approve / reject / edit; a cached copy is never shown —
 *         the panel shows a question only after the read WITH the review session; neighbours are read WITHOUT it
 *   AP-04 keys A / R / J / K only when focus is not in a text field (the REAL isTypingTarget; a checkbox keeps them)
 *   AP-05 checkbox (DESIGN_SYSTEM §19, owner; in app/(site)/admin/admin-polish.css, owner #175 B): 20 px, 6 px, 1.5 px
 *         --color-check-border (#858C9C, the token in app/globals.css), cl-blue when ticked, white tick in
 *         150 ms, focus ring + glow, 45 % disabled, system checkbox under forced colours; ADMIN scope only (the student
 *         site is untouched: no bare checkbox selector, default look of the primitive unchanged)
 *   AP-06 motion: every new animation / transition sits inside prefers-reduced-motion: no-preference, uses the motion
 *         tokens, opacity / transform only; no transition-all, no animate-in; the global reduce guard still last
 *   AP-07 Approve & next: disabled until all 6 are ticked; "Approving…" before the call; "Approved" only in the success
 *         path; an error puts the button back (never a success state); key A runs the same flow
 *   AP-08 drawer: one-row footer (‹ › with K / J tooltips, Edit, Reject, Send for review, Approve & next), the hint
 *         line, no "Answer: Option X" line, no "Not answered" chip, skeleton (never "Loading…"), short labels for all 6
 *   ADMIN-POLISH-2 (owner, 28 Dec 2026), in AP-08 / AP-09 / AP-11: the drawer's own dense question view (no outer card, no
 *         "Question 1", options ~46 px with "Correct" on the same line), "Your checks" title + Tick all in one row INSIDE
 *         the box; AP-11: "Approve N you've opened" stays ONE qfApproveAllSeenAction call with a 3-step dialog and no
 *         counter, the sticky toolbar is opaque with a shadow when pinned, the drawer ≤ 760 px, short passed-check chips
 *   AP-10 admin-polish.css (owner #175 B): imported by the admin layout only (+ fixtures); every selector in the admin
 *         scope; tokens only; keyframes cl-*; only @media (forced-colors: active) and (prefers-reduced-motion:
 *         no-preference); no @import / @layer / @supports
 *   AP-09 rendered states (react-dom/server on the REAL components): Approving… / Approved, "N of M" + progressbar,
 *         "N published ✓" + failures with reasons + the stop note, the skeleton (question + 4 options), the check chips
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const results = [];
async function test(name, fn) {
  try {
    const note = await fn();
    results.push({ name, ok: true, note });
  } catch (e) {
    results.push({ name, ok: false, note: e && e.message ? e.message : String(e) });
  }
}
function assert(c, m) {
  if (!c) throw new Error(m);
}
async function fires(fn, label) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
}
function swap(src, a, b) {
  assert(src.includes(a), `swap target missing: ${a.slice(0, 80)}`);
  return src.replace(a, b);
}

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const F = {
  polish: 'components/admin/questions/review-polish.tsx',
  bar: 'components/admin/questions/review-filter-bar.tsx',
  review: 'components/admin/questions/review-queue.tsx',
  css: 'app/globals.css',
  sheet: 'app/(site)/admin/admin-polish.css',
  checkbox: 'components/ui/checkbox.tsx',
  renderer: 'components/ui/domain/question-renderer.tsx',
  drawer: 'components/admin/studio/studio-drawer.tsx',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const polish = (src = SRC.polish) => loader({}, { [F.polish]: src })(F.polish);

/** the body of `name` (from its declaration to the matching close brace) */
function body(src, start) {
  const i = src.indexOf(start);
  if (i < 0) return '';
  let depth = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  return '';
}

// ------------------------------------------------------------------------------------------------------------- AP-01
async function rulePublishRunner(src) {
  const { publishOneByOne, PUBLISH_RUN_MAX } = polish(src);
  assert(PUBLISH_RUN_MAX === 50, `max ${PUBLISH_RUN_MAX}`);
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = [];
  const fake = (answers) => async (ids) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    calls.push(ids);
    await new Promise((r) => setTimeout(r, 2));
    inFlight--;
    const a = answers[ids[0]];
    if (a === 'throw') throw new Error('network');
    if (a === 'null') return null;
    if (a) return a;
    return { success: true, data: { done: [ids[0]], failed: [] } };
  };
  // 3 published, 2 refused with reasons; one call per question, one id each, one at a time; counter = answers
  const seen = [];
  const run = await publishOneByOne(
    ['a', 'b', 'c', 'd', 'e'],
    fake({
      b: { success: true, data: { done: [], failed: [{ id: 'b', message: 'Only approved questions can be published.' }] } },
      d: { success: false, errorCode: 'OPERATION_FAILED', error: 'This question failed a check.' },
    }),
    (n, r) => seen.push([n, r.done.length, r.failed.length]),
  );
  assert(calls.length === 5 && calls.every((c) => Array.isArray(c) && c.length === 1), `calls ${JSON.stringify(calls)}`);
  assert(maxInFlight === 1, `concurrency ${maxInFlight}`);
  assert(JSON.stringify(run.done) === '["a","c","e"]', `done ${run.done}`);
  assert(run.failed.length === 2 && run.failed[0].id === 'b' && /approved/.test(run.failed[0].message) && run.failed[1].id === 'd' && /failed a check/.test(run.failed[1].message), `failed ${JSON.stringify(run.failed)}`);
  assert(run.stopped === null, 'stopped without cause');
  assert(JSON.stringify(seen.map((s) => s[0])) === '[1,2,3,4,5]' && seen[0][1] === 1 && seen[1][2] === 1, `counter ${JSON.stringify(seen)}`);
  // a success answer that does not list the question is NOT a publish
  const quiet = await publishOneByOne(['x'], async () => ({ success: true, data: { done: [], failed: [] } }));
  assert(quiet.done.length === 0 && quiet.failed.length === 1, 'an answer without the id counted as published');
  // stop at a sign-in / permission refusal (auth shape and service shape); the rest are not sent
  for (const refusal of [{ ok: false, success: false, error: 'UNAUTHORIZED', code: 'UNAUTHORIZED', message: 'Sign in again.' }, { success: false, errorCode: 'QF_ADMIN_ONLY', error: 'Only an admin can publish in bulk.' }]) {
    calls.length = 0;
    const r = await publishOneByOne(['a', 'b', 'c'], fake({ b: refusal }));
    assert(calls.length === 2 && r.done.length === 1 && r.stopped && r.stopped.id === 'b' && r.failed.length === 0, `auth stop ${JSON.stringify(r)}`);
  }
  // no answer (thrown / empty): stop, nothing more sent
  for (const bad of ['throw', 'null']) {
    calls.length = 0;
    const r = await publishOneByOne(['a', 'b', 'c'], fake({ a: bad }));
    assert(calls.length === 1 && r.done.length === 0 && r.stopped && /No answer/.test(r.stopped.message), `no-answer stop (${bad})`);
  }
  // closed dialog: nothing more is sent
  calls.length = 0;
  let open = true;
  const r2 = await publishOneByOne(['a', 'b', 'c'], fake({}), (n) => {
    if (n === 1) open = false;
  }, () => open);
  assert(calls.length === 1 && r2.done.length === 1, `closed dialog kept sending (${calls.length})`);
  // > 50 refused before anything is sent
  calls.length = 0;
  let threw = false;
  try {
    await publishOneByOne(Array.from({ length: 51 }, (_, i) => `q${i}`), fake({}));
  } catch {
    threw = true;
  }
  assert(threw && calls.length === 0, '51 not refused');
  // the review page hands the runner the ONE existing bulk publish action (no new endpoint, no import in the part)
  const rq = code(SRC.review);
  assert(/publishOneByOne\(ids, \(one\) => qfBulkPublishAction\(one\) as Promise<Res>,/.test(rq), 'review-queue does not pass qfBulkPublishAction to the runner');
  return '5 questions → 3 published, 2 listed; auth stop ×2, no-answer stop ×2, closed dialog, 51 refused; concurrency 1';
}

// ------------------------------------------------------------------------------------------------------------- AP-02
function ruleCopy(src) {
  const p = polish(src);
  assert(p.publishTitle(1) === 'Publish 1 approved question?' && p.publishTitle(2) === 'Publish 2 approved questions?', 'title');
  assert(p.publishBody(1, 0) === 'Students will see it in practice and new mock tests.', `body 1: ${p.publishBody(1, 0)}`);
  assert(p.publishBody(3, 0) === 'Students will see them in practice and new mock tests.', 'body 3');
  assert(/ 1 selected question isn't approved yet and will be skipped\.$/.test(p.publishBody(2, 1)) && / 2 selected questions aren't approved yet/.test(p.publishBody(1, 2)), 'skipped copy');
  assert(p.publishAllLabel(12) === 'Publish all 12 approved' && p.publishAllLabel(50) === 'Publish all 50 approved' && p.publishAllLabel(51) === 'Publish 50 of 51 approved', 'publish all label');
  assert(p.selectionNote(2, 1) === '2 approved will publish, 1 not approved will be skipped' && p.selectionNote(0, 3) === 'none approved yet, nothing can be published', 'selection note');
  assert(p.KEEP_OPEN === 'Keep this window open until it finishes. If you close it, the rest stay approved and you can publish them again.', 'keep-open text');
  const rq = SRC.review;
  assert(/\{publishBody\(pubN, publishAll \? 0 : selectedIds\.length\)\}/.test(rq) && /publishTitle\(pubN\)/.test(rq) && /\{KEEP_OPEN\}/.test(rq), 'the dialog does not use the copy');
  return '1 / 2 / 3 / 50 / 51';
}

// ------------------------------------------------------------------------------------------------------------- AP-03
function ruleCache(src, review) {
  const { createItemCache } = polish(src);
  const c = createItemCache(3);
  ['a', 'b', 'c'].forEach((k) => c.set(k, k.toUpperCase()));
  c.get('a');
  c.set('a', 'A2'); // refresh moves it to the end
  c.set('d', 'D');
  assert(JSON.stringify(c.keys()) === '["c","a","d"]' && !c.has('b'), `lru ${c.keys()}`);
  c.drop('a');
  assert(!c.has('a') && c.get('a') === undefined, 'drop');
  assert(JSON.stringify(createItemCache().keys()) === '[]', 'default empty');
  for (let i = 0; i < 9; i++) c.set(`k${i}`, i);
  assert(c.keys().length === 3, 'max not kept');
  const rv = code(review);
  const panel = rv.slice(rv.indexOf('function ReviewPanel('));
  // shown only after the session read answered (getItem, never peek); never from the cache
  assert(/getItem\(versionId\)\.then\(\(res\) => \{[\s\S]{0,400}?cache\.current\.set\(versionId, \(res as \{ data: FocusItem \}\)\.data\);\s+show\(versionId, \(res as \{ data: FocusItem \}\)\.data\);/.test(panel), 'the panel shows something other than the session read');
  assert(!/cache\.current\.get\(/.test(panel) && !/show\([^)]*cache/.test(panel), 'a cached copy is shown');
  assert((panel.match(/\bpeek\(/g) || []).length === 1 && /peek\(id\)\.then/.test(panel), 'peek used beyond the read-ahead');
  // the panel's getItem is the read WITH the review session (it writes the viewed mark); peek is the same read WITHOUT it
  assert(/const getSessionItem = useCallback<GetItem>\(\(id\) => getItem\(id, reviewSessionId \|\| undefined\), \[getItem, reviewSessionId\]\);/.test(rv) && /getItem=\{getSessionItem\}/.test(rv), 'the panel does not read with the session');
  assert(/\n\s+peek=\{getItem\}/.test(rv) && /peek\(id\)\.then/.test(panel) && !/peek\(id, /.test(panel), 'the read-ahead uses the session read (it would write viewed marks)');
  assert(/const run = \(id: string, fn: \(\) => Promise<Res>, then: \(\) => void\) => \{\s+setActionError\(null\);\s+cache\.current\.drop\(id\);/.test(panel), 'not dropped from the cache on approve / reject / edit');
  return 'LRU 3; shown only after the session read; read-ahead without session; drop in run()';
}

// ------------------------------------------------------------------------------------------------------------- AP-04
function ruleTyping(src, review) {
  const { isTypingTarget } = polish(src);
  const el = (tagName, extra = {}) => ({ tagName, isContentEditable: false, ...extra });
  assert(isTypingTarget(el('INPUT', { type: 'text' })) && isTypingTarget(el('INPUT', { type: 'search' })) && isTypingTarget(el('TEXTAREA')) && isTypingTarget(el('SELECT')) && isTypingTarget(el('DIV', { isContentEditable: true })), 'a text field let keys through');
  assert(!isTypingTarget(el('INPUT', { type: 'checkbox' })) && !isTypingTarget(el('INPUT', { type: 'radio' })) && !isTypingTarget(el('BUTTON')) && !isTypingTarget(el('DIV')) && !isTypingTarget(null), 'a non-text target blocked keys');
  const rv = code(review);
  assert(/const t = isTypingTarget\(e\.target\) \? \(e\.target as HTMLElement\) : null;/.test(rv) && /if \(typing \|\| dialog\) return;/.test(rv), 'the drawer keys do not use the typing guard');
  assert(/if \(!versionId\) return;\s+const onKey = /.test(rv), 'keys work while the drawer is closed');
  return '5 text targets blocked; checkbox / radio / button / div pass';
}

// ------------------------------------------------------------------------------------------------------------- AP-05
const SEL = '[data-admin-shell] input[type="checkbox"]:not([data-student-preview] *)';
/** the declarations of the rule whose selector is exactly `sel` (outside @media unless `inMedia`) */
function block(css, sel, from = 0) {
  const i = css.indexOf(`${sel} {`, from);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i) + 1);
}
function ruleCheckbox(sheet, globals, checkbox) {
  const base = block(sheet, SEL);
  assert(base, 'base rule missing');
  for (const v of ['appearance: none;', 'width: 20px;', 'height: 20px;', 'border: 1.5px solid var(--color-check-border);', 'border-radius: 6px;', 'background-color: var(--color-surface);']) assert(base.includes(v), `base: ${v}`);
  assert(/transition:\s+background-color 150ms ease-out,\s+border-color 150ms ease-out;/.test(base), 'base transition');
  assert(/--color-check-border: #858c9c;/.test(globals) && (globals.match(/--color-check-border:/g) || []).length === 1, 'the border token is not #858C9C in app/globals.css');
  const tick = block(sheet, `${SEL}::after`);
  assert(/border: solid var\(--color-cl-white\);/.test(tick) && /transform: rotate\(45deg\) scale\(0\);/.test(tick) && /transition: transform 150ms ease-out;/.test(tick), 'tick');
  assert(/background-color: var\(--color-cl-blue\);\s+border-color: var\(--color-cl-blue\);/.test(block(sheet, `${SEL}:checked`)) && /transform: rotate\(45deg\) scale\(1\);/.test(block(sheet, `${SEL}:checked::after`)), 'ticked state');
  assert(/outline: 2px solid var\(--color-focus\);\s+outline-offset: 2px;\s+box-shadow: 0 0 0 4px color-mix\(in srgb, var\(--color-cl-blue\) 30%, transparent\);/.test(block(sheet, `${SEL}:focus-visible`)), 'focus');
  assert(/opacity: 0\.45;\s+cursor: not-allowed;/.test(block(sheet, `${SEL}:disabled`)), 'disabled');
  const fc = sheet.indexOf('@media (forced-colors: active) {');
  assert(fc > 0 && /appearance: auto;/.test(block(sheet, `  ${SEL}`, fc)) && /content: none;/.test(block(sheet, `  ${SEL}::after`, fc)), 'forced colours');
  // nothing of it is left in the root stylesheet (students do not download it)
  assert(!/ADMIN-POLISH — CHECKBOX|cl-check|input\[type="checkbox"\]:not\(\[data-student-preview\]/.test(globals), 'the checkbox rule is still in app/globals.css');
  // the primitive's default (student) look is unchanged; the admin look is opt-in
  assert(/look === "admin"[\s\S]{0,80}adminCheckClass[\s\S]{0,80}choiceInputClasses/.test(checkbox) && /look = "default"/.test(checkbox), 'the default look changed');
  return 'values + forced colours in admin-polish.css; token #858c9c in globals.css';
}

// ------------------------------------------------------------------------------------------------------------- AP-06
function ruleMotion(sheet, globals, files) {
  const at = sheet.indexOf('@media (prefers-reduced-motion: no-preference) {');
  assert(at > 0, 'the review motion is not inside prefers-reduced-motion: no-preference');
  const inner = sheet.slice(at, sheet.indexOf('\n}\n', at));
  const cls = ['cl-rv-body', 'cl-rv-out', 'cl-rv-in', 'cl-bump', 'cl-tick-pop', 'cl-row-leave', 'cl-fade-in'];
  for (const c of cls) assert(inner.includes(`[data-admin-shell] .${c}:not([data-student-preview] *) {`), `.${c} not guarded`);
  const outside = sheet.replace(inner, '');
  for (const c of cls) assert(!new RegExp(`\\.${c}\\b`).test(outside.replace(/\/\*[\s\S]*?\*\//g, '')), `.${c} also outside the guard`);
  const timings = [...inner.matchAll(/(?:transition|animation):\s*([^;]+);/g)].map((x) => x[1]);
  assert(timings.length >= 6 && timings.every((t) => /^(none|[\s\S]*var\(--dur-(micro|enter|sheet)\) var\(--ease-standard\)[\s\S]*)$/.test(t.trim())), `timings ${JSON.stringify(timings)}`);
  assert([...inner.matchAll(/transition:\s*([^;]+);/g)].every((x) => x[1].trim() === 'none' || x[1].split(',').every((p) => /^\s*(opacity|transform) /.test(p))), 'a transition on something other than opacity / transform');
  const keyframes = sheet.slice(sheet.indexOf('@keyframes '));
  assert(/@keyframes cl-bump/.test(keyframes) && [...keyframes.matchAll(/^\s+([a-z-]+):/gm)].every((x) => ['transform', 'opacity'].includes(x[1])), 'a keyframe animates something other than opacity / transform');
  assert(!/cl-rv-|cl-bump|cl-tick-pop|cl-row-leave|cl-fade-in/.test(globals), 'review motion is still in app/globals.css');
  assert(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?transition-duration: 0\.01ms !important;/.test(globals), 'the global reduce guard is gone');
  for (const [f, src] of Object.entries(files)) {
    const c = code(src);
    assert(!/\btransition-all\b/.test(c) && !/\banimate-in\b/.test(c), `${f}: transition-all / animate-in`);
    assert(!/(^|[\s"`'])(animate-(spin|pulse|ping|bounce)|transition-(transform|opacity|colors|\[))/.test(c.replace(/motion-safe:\S+/g, '')), `${f}: motion without motion-safe:`);
  }
  return `${timings.length} timings, tokens only; guarded`;
}

// ------------------------------------------------------------------------------------------------------------- AP-10
/** the admin sheet (owner #175 B): admin layout only, A-01 discipline, only the two @media queries, keyframes cl-* */
function ruleSheet(sheet, importers) {
  const real = importers.filter((f) => !f.endsWith('.fixture.tsx'));
  assert(real.length === 1 && real[0] === 'app/(site)/admin/layout.tsx', `admin-polish.css imported by: ${real.join(', ') || 'nothing'} (must be the admin layout only)`);
  const body = sheet.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/@import|@layer|@supports|@font-face|@container/.test(body), 'an @import / @layer / @supports block');
  const media = [...body.matchAll(/@media ([^{]+)\{/g)].map((m) => m[1].trim());
  assert(media.length === 2 && media.includes('(forced-colors: active)') && media.includes('(prefers-reduced-motion: no-preference)'), `@media queries: ${JSON.stringify(media)}`);
  assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(|(?<![-\w])(white|black|red|blue|green|gray|grey)\b\s*[;)]/.test(sheet), 'a colour literal (tokens only)');
  const frames = [...body.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]);
  assert(frames.length >= 1 && frames.every((k) => /^cl-[a-z-]+$/.test(k)), `keyframes ${frames}`);
  const noFrames = body.replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const selectors = [...noFrames.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].replace(/@media [^{]+\{/, '').trim());
  assert(selectors.length >= 15, `rules ${selectors.length}`);
  for (const sel of selectors)
    for (const part of sel.split(/,(?![^(]*\))/)) {
      const q = part.trim();
      assert(q.startsWith('[data-admin-shell] ') && /:not\(\[data-student-preview\] \*\)/.test(q), `selector outside the admin scope: ${q}`);
    }
  return `${selectors.length} rules, 2 @media, keyframes ${frames.join(' / ')}; admin layout + ${importers.length - 1} fixture(s)`;
}

// ------------------------------------------------------------------------------------------------------------- AP-07
function ruleApprove(review) {
  const rv = code(review);
  const panel = rv.slice(rv.indexOf('function ReviewPanel('));
  assert(/const \[approveState, setApproveState\] = useState<ApproveState>\("idle"\);/.test(panel), 'no approve state');
  const send = body(panel, 'const sendApproval = (');
  assert(/^const sendApproval = \(id: string, ticked: QuestionReviewChecklist, via: "button" \| "key_A"\) => \{\s+setApproveState\("busy"\);\s+run\(id, \(\) => qfApproveAction\(id, ticked, undefined, via\) as Promise<Res>, \(\) => celebrate\(id, /.test(send), 'Approving… is not shown before the call, or Approved is not success-only');
  const runBody = body(panel, 'const run = (id: string');
  assert(/if \(err\) \{\s+setActionError\(err\);\s+reload\(id\);\s+setApproveState\("idle"\);/.test(runBody) && /\} else then\(\);/.test(runBody), 'an error does not put the button back');
  const cel = body(panel, 'const celebrate = (');
  assert(/^const celebrate = \(id: string, next: \(\) => void\) => \{\s+setApproveState\("done"\);\s+onApproved\(id\);/.test(cel), 'celebrate');
  assert((panel.match(/setApproveState\("done"\)/g) || []).length === 1, '"Approved" set outside the success path');
  const approve = body(panel, 'const approve = () =>');
  assert(/if \(!versionId \|\| !canApprove\) return;\s+if \(approveState !== "idle"\) return;/.test(approve), 'double click possible');
  assert(/approveState !== "idle"\) return;/.test(body(panel, 'const confirmAllAndApprove = () =>')), 'key A can approve twice');
  const btns = panel.match(/<button type="button" onClick=\{approve\}[^>]*>/g) || [];
  assert(btns.length === 2 && btns.every((b) => /disabled=\{!canApprove\}/.test(b) && /aria-disabled=\{approveState !== "idle" \|\| undefined\}/.test(b) && /data-approve-state=\{approveState\}/.test(b)), 'Approve buttons not gated');
  assert((panel.match(/<ApproveLabel state=\{approveState\} \/>/g) || []).length === 2, 'Approve label');
  assert(/const canApprove = !!item && approvable && allTicked && blocking\.length === 0 && !isPending;/.test(panel), 'Approve not disabled until all 6 are ticked');
  return 'busy → server → done | error → idle; A = same flow; one at a time';
}

// ------------------------------------------------------------------------------------------------------------- AP-08
function ruleDrawer(review, renderer) {
  const rv = code(review);
  const panel = rv.slice(rv.indexOf('function ReviewPanel('));
  const footer = panel.slice(panel.indexOf('footer={'), panel.indexOf('      }\n    >'));
  assert(/aria-label="Previous question \(K\)" title="Previous \(K\)"/.test(footer) && /aria-label="Next question \(J\)" title="Next \(J\)"/.test(footer), '‹ › without K / J');
  assert(/sm:flex-nowrap/.test(footer) && footer.indexOf('data-review-prev') < footer.indexOf('setDialog("edit")') && footer.indexOf('setDialog("edit")') < footer.indexOf('setDialog("reject")'), 'footer order / one row');
  assert(review.includes('"Tick your 6 checks, or press A · J/K next/previous · R reject"') && /data-review-hint=""/.test(footer), 'hint line');
  assert(!/>Answer<\/h3>/.test(panel) && !/`Option \$\{d\.correctKey\}`/.test(panel), 'the duplicate Answer line is back');
  // ADMIN-POLISH-2 item 1: the drawer shows its own admin view — no student card, no "Question 1", no verdict chip
  assert(/<ReviewQuestionView stem=\{d\.stem\} imageUrl=\{d\.imageUrl\} options=\{d\.options\} correctKey=\{d\.correctKey\} \/>/.test(panel) && !/<QuestionRenderer\b/.test(rv) && !/Not answered/.test(rv), 'the drawer does not use the dense admin view');
  const view = rv.slice(rv.indexOf('function ReviewQuestionView('), rv.indexOf('function ReviewPanel('));
  assert(view && !/<article\b|rounded-card|Question \{|questionNumber/.test(view), 'the admin view has a card or a "Question 1" label');
  const li = view.slice(view.indexOf('<li '), view.indexOf('</li>') + 5);
  assert(/className="cl-rq-option rounded-control text-body" data-right=\{right \|\| undefined\}/.test(li) && /\{right && <span className="cl-rq-correct[^"]*" data-review-correct="">Correct<span className="sr-only"> answer<\/span><\/span>\}/.test(li), '"Correct" is not on the option\'s own line');
  assert(/<span className="sr-only">Option \{o\.key\}: <\/span>/.test(li) && /<UnderlineText text=\{o\.text\} \/>/.test(li) && /<UnderlineText text=\{stem\} \/>/.test(view), 'option / stem text not via the shared renderer');
  // item 4: the title and Tick all share one row inside the box; the legend stays for screen readers
  const box = panel.slice(panel.indexOf('<fieldset className="cl-rq-checks'), panel.indexOf('</fieldset>'));
  assert(/<legend className="sr-only">Your checks<\/legend>/.test(box) && /<p className="cl-rq-checks-title[^"]*" aria-hidden="true">Your checks<\/p>/.test(box) && /className="focus-ring cl-rq-tick-all /.test(box) && !/-top-6|absolute/.test(box) && /cl-rq-checks-grid/.test(box), 'Your checks: header not inside the box');
  assert(/\{review && verdict && skipped && <Badge tone="neutral">Not answered<\/Badge>\}/.test(renderer) && /verdict = true,/.test(renderer), 'the renderer default changed (students)');
  assert(/\{!item && !loadError && versionId && <ReviewBodySkeleton \/>\}/.test(panel) && !/Loading…<\/p>/.test(panel), 'Loading… instead of the skeleton');
  assert(/versionId && dialog !== "edit" \? \(/.test(footer), 'the footer disappears while the next question loads');
  const short = review.slice(review.indexOf('const CHECK_SHORT'), review.indexOf('};', review.indexOf('const CHECK_SHORT')));
  const want = { correct_key_verified: 'Answer key verified', explanation_correct: 'Explanation correct, explains the trap', no_ambiguity: 'Only one defensible answer', topic_correct: 'Topic / subtopic right', difficulty_sensible: 'Difficulty fits the exam', provenance_verified: 'Source verified (PYQ or original)' };
  for (const [k, v] of Object.entries(want)) assert(short.includes(`${k}: "${v}",`), `short label ${k}`);
  const ids = [...read('types/question-factory.ts').matchAll(/\{ id: '([a-z_]+)', label:/g)].map((m) => m[1]);
  assert(ids.length === 6 && ids.every((i) => i in want), `checklist ids ${ids}`);
  assert(/\{CHECK_SHORT\[c\.id\]\}/.test(panel) && /sm:grid-cols-2/.test(panel), 'checks not in a 2-column grid with short labels');
  assert(/<AutoCheckChips checks=\{item\.checks\} \/>/.test(panel), 'automatic checks not chips');
  return 'footer one row, hint, no Answer line / Not answered, skeleton, 6 short labels';
}

// ------------------------------------------------------------------------------------------------------------- AP-11
/** ADMIN-POLISH-2 items 2, 3, 5, 6 */
function rulePolish2(review, polishSrc, sheet, drawer) {
  const rv = code(review);
  // item 2: still ONE qfApproveAllSeenAction call for the batch; the dialog stays open on its done step
  const run = body(rv, 'const runApproveSeen = async () =>');
  assert((rv.match(/qfApproveAllSeenAction\(/g) || []).length === 1 && /await qfApproveAllSeenAction\(ids, reviewSessionId\)/.test(run), 'approve-seen is not one existing call');
  assert(!/setFast\(null\)/.test(run), 'the dialog closes before showing its result');
  assert(/const seenPhase: "confirm" \| "progress" \| "done" = fastResult \? "done" : isFastRunning \? "progress" : "confirm";/.test(rv), 'approve-seen steps');
  assert(/\{seenPhase === "progress" && <ApproveSeenRunning total=\{fastIds\.length\} \/>\}/.test(rv) && /<ApproveSeenDone done=\{fastResult\.done\.length\} failed=\{fastResult\.failed\.length\}>/.test(rv), 'approve-seen steps not shown');
  const pc = code(polishSrc);
  const ring = pc.slice(pc.indexOf('export function ApproveSeenRunning('), pc.indexOf('export function ApproveSeenDone('));
  assert(ring && !/progressbar|aria-valuenow|answered|setInterval|setTimeout/.test(ring), 'approve-seen shows a counter it cannot know');
  // item 3: the toolbar is an opaque sticky bar with a shadow when pinned
  assert(/<div ref=\{barRef\} className=\{`cl-rq-bar \$\{barStuck \? "rounded-b-card" : "rounded-card"\}/.test(rv) && /data-stuck=\{barStuck \|\| undefined\}/.test(rv) && !/sticky top-2/.test(rv), 'toolbar not the sticky bar');
  const bar = sheet.slice(sheet.indexOf('[data-admin-shell] .cl-rq-bar:not('), sheet.indexOf('}', sheet.indexOf('[data-admin-shell] .cl-rq-bar:not(')));
  assert(/position: sticky;/.test(bar) && /top: calc\(-1px - clamp\(16px, \(100vw - 639px\) \* 1000, 24px\)\);/.test(bar) && /background-color: var\(--color-cl-blue-tint\);/.test(bar) && !/transparent|color-mix|opacity/.test(bar), 'toolbar not opaque / not sticky at the top');
  assert(/\.cl-rq-bar\[data-stuck\]:not\(\[data-student-preview\] \*\) \{\s+box-shadow: var\(--shadow-e2\);/.test(sheet), 'no shadow when pinned');
  assert(/e\.intersectionRatio < 1 && e\.boundingClientRect\.top < e\.intersectionRect\.top/.test(code(polishSrc)), 'pinned is not "cut off at the top"');
  assert(/\{ root: scrollParent\(el\), threshold: \[1\] \}/.test(code(polishSrc)) && /overflowY\)\) return p;/.test(code(polishSrc)), 'the observer measures against the window, not the scroll area (#admin-content)');
  // item 5: the review drawer ≤ 760 px, full width on a phone
  assert(/\bwide\s+variant="review"/.test(rv) && /data-drawer-variant=\{variant\}/.test(drawer), 'review drawer not marked');
  assert(/dialog\[data-drawer-variant="review"\]:not\(\[data-student-preview\] \*\) \{\s+width: min\(760px, 100vw\);\s+max-width: 100vw;/.test(sheet), 'drawer width (and the full width on a phone)');
  // item 1 (CSS): options at least 46 px
  assert(/\.cl-rq-option:not\(\[data-student-preview\] \*\) \{[^}]*min-height: 46px;[^}]*padding: 8px 14px;/.test(sheet), 'option rows');
  // item 6: exactly the owner's five short names
  const want = { answer_key: 'Answer key', explanation: 'Explanation', topic_mapped: 'Topic mapped', no_duplicate: 'No duplicate', difficulty_set: 'Difficulty' };
  const map = polishSrc.slice(polishSrc.indexOf('export const CHECK_CHIP_SHORT'), polishSrc.indexOf('};', polishSrc.indexOf('export const CHECK_CHIP_SHORT')));
  for (const [k, v] of Object.entries(want)) assert(map.includes(`  ${k}: "${v}",`), `short chip ${k}`);
  return 'one approve-seen call, 3 steps, no counter; opaque sticky bar + shadow; drawer 760 px; 46 px options; 5 short chips';
}

// ------------------------------------------------------------------------------------------------------------- AP-09
function ruleRendered(src) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const p = polish(src);
  const html = (el) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');
  const busy = html(React.createElement(p.ApproveLabel, { state: 'busy' }));
  assert(/Approving…/.test(busy) && /motion-safe:animate-spin/.test(busy) && !/Approved/.test(busy), `busy ${busy}`);
  const done = html(React.createElement(p.ApproveLabel, { state: 'done' }));
  assert(/Approved/.test(done) && /cl-tick-pop/.test(done) && !/Approving/.test(done), 'done');
  assert(/Approve &amp; next/.test(html(React.createElement(p.ApproveLabel, { state: 'idle' }))), 'idle');
  const prog = html(React.createElement(p.PublishRunning, { answered: 3, total: 5 }));
  assert(/data-publish-count="">3 of 5</.test(prog) && /role="progressbar"/.test(prog) && /aria-valuenow="3"/.test(prog) && /aria-valuemax="5"/.test(prog) && /scaleX\(0\.6\)/.test(prog) && /Keep this window open/.test(prog), 'progress');
  const run = { done: ['a', 'b'], failed: [{ id: 'c', message: 'Only approved questions can be published.' }], stopped: null };
  const doneHtml = html(React.createElement(p.PublishDone, { run, notSent: 0, stemOf: (id) => `Stem ${id}` }));
  assert(/2 published ✓/.test(doneHtml) && /Stem c<\/span>: Only approved questions can be published\./.test(doneHtml) && /1 could not be published\./.test(doneHtml) && !/data-publish-stopped/.test(doneHtml), 'done step');
  const stopHtml = html(React.createElement(p.PublishDone, { run: { done: [], failed: [], stopped: { id: 'a', message: 'Sign in again.' } }, notSent: 3, stemOf: String }));
  assert(/0 published</.test(stopHtml) && /Stopped: Sign in again\./.test(stopHtml) && /3 questions were not published\. They stay approved/.test(stopHtml), 'stop note');
  const sk = html(React.createElement(p.ReviewBodySkeleton));
  assert(/aria-busy="true"/.test(sk) && (sk.match(/h-12 w-full/g) || []).length === 4 && !/Loading…/.test(sk), 'skeleton');
  const chips = html(React.createElement(p.AutoCheckChips, { checks: [{ id: 'k', label: 'Answer key set', ok: true, blocking: true, reason: '' }, { id: 'o', label: 'Four options', ok: false, blocking: true, reason: 'Only 3 options.' }] }));
  assert(/data-check="ok"/.test(chips) && /data-check="blocking"/.test(chips) && /· Only 3 options\./.test(chips) && /failed, blocks approval/.test(chips), 'chips');
  // ADMIN-POLISH-2 item 2: one server call → a turning ring and "Approving N…" (no counter, no bar), then "N approved ✓"
  const seenRun = html(React.createElement(p.ApproveSeenRunning, { total: 7 }));
  assert(/data-approve-seen-count="">Approving 7…</.test(seenRun) && /motion-safe:animate-spin/.test(seenRun) && !/role="progressbar"| of \d|aria-valuenow/.test(seenRun), `approve-seen progress ${seenRun}`);
  const seenDone = html(React.createElement(p.ApproveSeenDone, { done: 3, failed: 1 }, React.createElement('ul', { 'data-list': '' })));
  assert(/data-approve-seen-result="">3 approved ✓</.test(seenDone) && /1 could not be approved\./.test(seenDone) && /<ul data-list="">/.test(seenDone) && /They are ready to publish\./.test(seenDone), 'approve-seen done');
  const seenNone = html(React.createElement(p.ApproveSeenDone, { done: 0, failed: 2 }));
  assert(/>0 approved</.test(seenNone) && /Nothing was approved\./.test(seenNone) && /Nothing changed for them\./.test(seenNone), 'approve-seen nothing approved');
  // item 6: passed checks show a short name; a failed one keeps the server's label and detail
  const short = html(React.createElement(p.AutoCheckChips, { checks: [
    { id: 'answer_key', label: 'Answer key present', ok: true, blocking: true, reason: '' },
    { id: 'explanation', label: 'Explanation written', ok: false, blocking: true, reason: 'No explanation is stored.' },
    { id: 'difficulty_set', label: 'Difficulty set', ok: true, blocking: true, reason: '' },
  ] }));
  assert(/<span>Answer key<\/span>/.test(short) && /<span>Difficulty<\/span>/.test(short) && /<span>Explanation written<\/span>/.test(short) && /· No explanation is stored\./.test(short), `short chips ${short}`);
  return 'approve ×3, progress, done, stop, skeleton, chips; approve-seen ring + done; short chips';
}

(async () => {
  await test('AP-01 publish runner: one at a time, counts only server answers, failures listed, stops on auth / no answer, ≤ 50', async () => {
    const note = await rulePublishRunner(SRC.polish);
    await fires(() => rulePublishRunner(swap(SRC.polish, 'if (done.includes(id)) run.done.push(id);', 'run.done.push(id);')), 'counted without the server listing it');
    await fires(() => rulePublishRunner(swap(SRC.polish, '      if (isAuthRefusal(res)) {\n        run.stopped = { id, message };\n        break;\n      }\n', '')), 'auth refusal not stopping');
    await fires(() => rulePublishRunner(swap(SRC.polish, 'if (ids.length > PUBLISH_RUN_MAX) throw', 'if (ids.length > 500) throw')), 'cap 500');
    await fires(() => rulePublishRunner(swap(SRC.polish, '    if (!shouldContinue()) break;\n', '')), 'closed dialog ignored');
    await fires(() => rulePublishRunner(swap(SRC.polish, 'const res = (await publishOne([id]).catch(() => null)) as Res | null;', 'const res = (await publishOne(ids).catch(() => null)) as Res | null;')), 'whole batch per call');
    await fires(() => rulePublishRunner(swap(SRC.polish, '    onAnswer?.(i + 1, run);', '    onAnswer?.(ids.length, run);')), 'counter ahead of the answers');
    return note;
  });
  await test('AP-02 copy: singular / plural, Publish 50 of N, keep-open, selection note', async () => {
    const note = ruleCopy(SRC.polish);
    await fires(() => ruleCopy(swap(SRC.polish, 'plural(n, "it", "them")', '"them"')), 'always them');
    await fires(() => ruleCopy(swap(SRC.polish, '(total > PUBLISH_RUN_MAX ?', '(false ?')), 'over 50 label');
    return note;
  });
  await test('AP-03 J / K cache: LRU, dropped after a decision; shown only after the session read; read-ahead without session', async () => {
    const note = ruleCache(SRC.polish, SRC.review);
    await fires(() => ruleCache(swap(SRC.polish, '      m.delete(id);\n      m.set(id, v);', '      m.set(id, v);')), 'no LRU refresh');
    await fires(() => ruleCache(SRC.polish, swap(SRC.review, '    cache.current.drop(id); // a decision', '    // a decision')), 'no drop');
    await fires(() => ruleCache(SRC.polish, swap(SRC.review, '      if (cache.current.has(id)) continue;', '      if (cache.current.has(id)) { show(id, cache.current.get(id)!); continue; }')), 'cached copy shown');
    await fires(() => ruleCache(SRC.polish, swap(SRC.review, 'peek={getItem}', 'peek={getSessionItem}')), 'read-ahead with the session');
    return note;
  });
  await test('AP-04 keys only outside text fields (the real isTypingTarget)', async () => {
    const note = ruleTyping(SRC.polish, SRC.review);
    await fires(() => ruleTyping(swap(SRC.polish, '/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? "")', '/^(INPUT|SELECT)$/.test(el.tagName ?? "")'), SRC.review), 'textarea typing');
    await fires(() => ruleTyping(swap(SRC.polish, '["checkbox", "radio", "button"]', '["radio", "button"]'), SRC.review), 'checkbox blocks keys');
    return note;
  });
  await test('AP-05 checkbox §19: 20 px · 6 px · 1.5 px #858C9C token · blue · tick 150 ms · focus · 45 % · forced colours', async () => {
    const note = ruleCheckbox(SRC.sheet, SRC.css, SRC.checkbox);
    await fires(() => ruleCheckbox(SRC.sheet, swap(SRC.css, '--color-check-border: #858c9c;', '--color-check-border: #b8bed0;'), SRC.checkbox), 'old border');
    await fires(() => ruleCheckbox(swap(SRC.sheet, 'border-radius: 6px;', 'border-radius: 4px;'), SRC.css, SRC.checkbox), 'radius');
    await fires(() => ruleCheckbox(swap(SRC.sheet, '    content: none;\n  }\n}', '    content: "";\n  }\n}'), SRC.css, SRC.checkbox), 'forced colours tick');
    await fires(() => ruleCheckbox(SRC.sheet, SRC.css + '\n.cl-check { width: 20px; }\n', SRC.checkbox), 'rule back in the root stylesheet');
    return note;
  });
  await test('AP-06 motion: reduced-motion guarded, tokens, opacity / transform only; no transition-all / animate-in', async () => {
    const files = { [F.polish]: SRC.polish, [F.bar]: SRC.bar, [F.review]: SRC.review };
    const note = ruleMotion(SRC.sheet, SRC.css, files);
    await fires(() => ruleMotion(swap(SRC.sheet, 'transition: opacity var(--dur-sheet) var(--ease-standard);', 'transition: opacity 300ms ease;'), SRC.css, files), 'raw timing');
    await fires(() => ruleMotion(swap(SRC.sheet, 'transition: opacity var(--dur-sheet) var(--ease-standard);', 'transition: height var(--dur-sheet) var(--ease-standard);'), SRC.css, files), 'height transition');
    await fires(() => ruleMotion(SRC.sheet + '\n[data-admin-shell] .cl-bump:not([data-student-preview] *) { animation: cl-bump 300ms; }\n', SRC.css, files), 'motion outside the guard');
    await fires(() => ruleMotion(SRC.sheet, SRC.css, { ...files, [F.polish]: swap(SRC.polish, 'motion-safe:animate-spin', 'animate-spin') }), 'spinner without motion-safe');
    return note;
  });
  await test('AP-10 admin-polish.css: admin layout only; admin scope; tokens only; keyframes cl-*; only forced-colors + reduced-motion @media', async () => {
    const all = [];
    const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const r = `${d}/${e.name}`; if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(r); } else if (/\.(tsx?|css)$/.test(e.name)) all.push(r); } };
    ['app', 'components', 'lib'].forEach(walk);
    const importers = all.filter((f) => /\.tsx?$/.test(f) && /import\s+["'][^"']*admin-polish\.css["']/.test(read(f)));
    const otherCss = all.filter((f) => f.endsWith('.css') && /@import[^;]*admin-polish/.test(read(f)));
    assert(otherCss.length === 0, `imported from a stylesheet: ${otherCss}`);
    const note = ruleSheet(SRC.sheet, importers);
    await fires(() => ruleSheet(SRC.sheet, [...importers, 'app/(focus)/practice/session/page.tsx']), 'a student page loads the sheet');
    await fires(() => ruleSheet(swap(SRC.sheet, '[data-admin-shell] input[type="checkbox"]:not([data-student-preview] *):disabled {', 'input[type="checkbox"]:disabled {'), importers), 'a rule outside the admin shell');
    await fires(() => ruleSheet(swap(SRC.sheet, '[data-admin-shell] .cl-row-leave:not([data-student-preview] *) {', '[data-admin-shell] .cl-row-leave {'), importers), 'a rule that reaches into a student preview');
    await fires(() => ruleSheet(swap(SRC.sheet, 'background-color: var(--color-success-700);', 'background-color: #0e7a52;'), importers), 'a colour literal');
    await fires(() => ruleSheet(swap(SRC.sheet, 'border: solid var(--color-cl-white);', 'border: solid rgb(255 255 255);'), importers), 'an rgb() literal');
    await fires(() => ruleSheet(swap(SRC.sheet, 'border: solid var(--color-cl-white);', 'border: solid white;'), importers), 'a named colour');
    await fires(() => ruleSheet(swap(SRC.sheet, '@keyframes cl-fade-in {', '@keyframes fadeIn {'), importers), 'a keyframe not named cl-*');
    await fires(() => ruleSheet(SRC.sheet + '\n@media (min-width: 640px) { [data-admin-shell] .x:not([data-student-preview] *) { opacity: 1; } }\n', importers), 'a third @media query');
    await fires(() => ruleSheet(SRC.sheet + '\n@layer components { [data-admin-shell] .x:not([data-student-preview] *) { opacity: 1; } }\n', importers), 'a layer');
    await fires(() => ruleSheet('@import "./other.css";\n' + SRC.sheet, importers), 'an @import');
    await fires(() => ruleSheet(SRC.sheet + '\n@supports (display: grid) { [data-admin-shell] .x:not([data-student-preview] *) { opacity: 1; } }\n', importers), 'an @supports block');
    return note;
  });
  await test('AP-07 Approve & next: gated by the 6 checks; Approving… → server → Approved; an error resets; A = same flow', async () => {
    const note = ruleApprove(SRC.review);
    await fires(() => ruleApprove(swap(SRC.review, '        setApproveState("idle"); // a refusal', '        // a refusal')), 'error keeps Approving');
    await fires(() => ruleApprove(swap(SRC.review, '    setApproveState("busy");\n    run(id', '    setApproveState("done");\n    run(id')), 'fake success');
    await fires(() => ruleApprove(swap(SRC.review, '    if (approveState !== "idle") return; // one approval', '    // one approval')), 'double click');
    return note;
  });
  await test('AP-08 drawer: dense admin view (no card, no "Question 1", Correct on the line), checks header inside, one-row footer + hint, skeleton, short labels', async () => {
    const note = ruleDrawer(SRC.review, SRC.renderer);
    await fires(() => ruleDrawer(swap(SRC.review, '<ReviewQuestionView stem={d.stem} imageUrl={d.imageUrl} options={d.options} correctKey={d.correctKey} />', '<QuestionRenderer questionNumber={1} questionText={d.stem} options={d.options} selectedOption={null} mode="review" />'), SRC.renderer), 'student card back');
    await fires(() => ruleDrawer(swap(SRC.review, '<div className="space-y-3" data-review-question="">', '<div className="space-y-3 rounded-card border border-line p-4" data-review-question="">'), SRC.renderer), 'outer card');
    await fires(() => ruleDrawer(swap(SRC.review, '              {right && <span className="cl-rq-correct', '              </li>\n              {right && <span className="cl-rq-correct'), SRC.renderer), 'Correct on its own line');
    await fires(() => ruleDrawer(swap(SRC.review, 'className="focus-ring cl-rq-tick-all ', 'className="focus-ring absolute -top-6 right-3 cl-rq-tick-all '), SRC.renderer), 'Tick all on the border');
    await fires(() => ruleDrawer(swap(SRC.review, '<legend className="sr-only">Your checks</legend>', ''), SRC.renderer), 'no legend');
    await fires(() => ruleDrawer(swap(SRC.review, '{!item && !loadError && versionId && <ReviewBodySkeleton />}', '{!item && !loadError && versionId && <p>Loading…</p>}'), SRC.renderer), 'Loading…');
    await fires(() => ruleDrawer(SRC.review, swap(SRC.renderer, 'verdict = true,', 'verdict = false,')), 'student default changed');
    return note;
  });
  await test('AP-11 ADMIN-POLISH-2: one approve-seen call in 3 steps (no counter), opaque sticky toolbar + shadow, drawer ≤ 760 px, short chips', async () => {
    const args = (r = SRC.review, pl = SRC.polish, sh = SRC.sheet, dr = SRC.drawer) => rulePolish2(r, pl, sh, dr);
    const note = args();
    await fires(() => args(swap(SRC.review, 'const res = (await qfApproveAllSeenAction(ids, reviewSessionId).catch(() => null)) as Res | null;', 'const res = null as Res | null;\n    for (const one of ids) await qfApproveAllSeenAction([one], reviewSessionId);')), 'one call per question');
    await fires(() => args(swap(SRC.review, '      setFastResult(out);\n', '      setFastResult(out);\n      if (out.failed.length === 0) setFast(null);\n')), 'closes before the result');
    await fires(() => args(undefined, swap(SRC.polish, '    <div className="flex items-center gap-4" data-approve-seen-step="progress">', '    <div className="flex items-center gap-4" data-approve-seen-step="progress" role="progressbar" aria-valuenow={0}>')), 'a counter');
    await fires(() => args(undefined, undefined, swap(SRC.sheet, '  top: calc(-1px - clamp(16px, (100vw - 639px) * 1000, 24px));\n  z-index: 10;\n  background-color: var(--color-cl-blue-tint);', '  top: calc(-1px - clamp(16px, (100vw - 639px) * 1000, 24px));\n  z-index: 10;\n  background-color: color-mix(in srgb, var(--color-cl-blue-tint) 80%, transparent);')), 'see-through bar');
    await fires(() => args(undefined, undefined, swap(SRC.sheet, '  box-shadow: var(--shadow-e2);\n}', '}')), 'no shadow');
    await fires(() => args(undefined, undefined, swap(SRC.sheet, 'width: min(760px, 100vw);', 'width: 760px;')), 'not full width on a phone');
    await fires(() => args(undefined, undefined, swap(SRC.sheet, '  max-width: 100vw;\n', '')), 'the dialog cap left on a phone');
    await fires(() => args(undefined, swap(SRC.polish, '  difficulty_set: "Difficulty",', '  difficulty_set: "Difficulty set",')), 'long chip');
    await fires(() => args(undefined, undefined, undefined, swap(SRC.drawer, '      data-drawer-variant={variant}\n', '')), 'drawer not marked');
    await fires(() => args(undefined, swap(SRC.polish, '{ root: scrollParent(el), threshold: [1] }', '{ threshold: [1] }')), 'measured against the window');
    await fires(() => args(undefined, undefined, swap(SRC.sheet, 'top: calc(-1px - clamp(16px, (100vw - 639px) * 1000, 24px));', 'top: -1px;')), 'stops below the scroll area padding (rows show above it)');
    return note;
  });
  await test('AP-09 rendered states (react-dom/server): approve ×3, progress, done + failures, stop note, skeleton, chips', async () => {
    const note = ruleRendered(SRC.polish);
    await fires(() => ruleRendered(swap(SRC.polish, '{answered} of {total}', '{total} of {total}')), 'counter shows the total');
    await fires(() => ruleRendered(swap(SRC.polish, '          Approving {total}…', '          0 of {total}')), 'a fake counter');
    await fires(() => ruleRendered(swap(SRC.polish, 'export const chipLabel = (c: AutoCheck) => (c.ok ? (CHECK_CHIP_SHORT[c.id] ?? c.label) : c.label);', 'export const chipLabel = (c: AutoCheck) => CHECK_CHIP_SHORT[c.id] ?? c.label;')), 'failure loses its label');
    return note;
  });

  console.log('ADMIN-POLISH · Questions › Review polish — offline gate');
  for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? (r.ok ? ` — ${r.note}` : `\n        ${r.note}`) : ''}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nADMIN-POLISH: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
