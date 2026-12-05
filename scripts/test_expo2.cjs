#!/usr/bin/env node
/**
 * EXPO-2 /expo story v2 (docs/design/EXPO_V2_SPEC.md §4) — offline gate EXPO-2 (no network, no DB). Replaces EXPO-1.
 *   X-1 config: ?ref pattern (ainexus / booth / share and any ^[a-z0-9_-]{1,32}$; no folding), ?mode=kiosk exactly,
 *       EXPO_CHALLENGE_MOCK_ID (UUID or null), EXPO_FEEDBACK_FALLBACK_URL (https, no credentials, ≤ 500) → scene 10 mode
 *   X-2 own layout: /expo lives in app/(expo) with a layout that renders no AppShell / site header / footer; nothing is
 *       left in app/(site)/expo; the story markup has no <header> / <footer> / site nav
 *   X-3 10 scenes (data-scene 1…10), scene 1 visible and 2–10 hidden on first paint; 10 progress bars; Skip; an
 *       aria-live "Scene 1 of 10"; every scene labelled by its h2; one visually hidden h1
 *   X-4 honesty — exams: only SSC CGL may read "Live" (and only when the live read says so); every other chip "Coming soon"
 *   X-5 honesty — Hindi: the page uses the L-11 helper (hindiClaimLive); below the bar "हिंदी on the way" (scenes 3 + 8),
 *       never "English + हिंदी"; above it "English + हिंदी"
 *   X-6 honesty — coins: "Example", "Store opens soon", "no cash value" present; pilot numbers only in a sentence with
 *       "pilot"; every earn rule other than +20 for finishing a mock (decision #85) carries "Example"
 *   X-7 honesty — features: Memory Lock "Coming soon" exactly when the flag is off; Day 1/3/7/14 (no Day 21); the toast
 *       says "counted" (never "recorded"); the learn card is "Example lesson" and links only when a lesson href is set;
 *       "50+" is a goal ("Designed to scale to"); CGL "live today" only when live; challenge length only from the mock's data
 *   X-8 noindex + headers: metadata noIndex: true; "/expo/:path*" in the X-Robots-Tag list; X-Frame-Options DENY on
 *       every route (next.config)
 *   X-9 no external script, no analytics, no tracker, no cookie / storage in the page or story (the FEEDBACK-1 action
 *       alone sets its cookies); only https links are wa.me (share) and the configured fallback
 *   X-10 reduced motion: every keyframe runs FROM a state TO the normal one (a `to` only where it equals the normal
 *        state), the prefers-reduced-motion block removes every animation and transition; no colour literal; no text
 *        under 12 px; motion is CSS only (no animation library)
 *   X-11 feedback: the FEEDBACK-1 form only in form mode; fallback → the external link, no form / input; share-only →
 *        the presenters line, no form; WhatsApp share is a plain wa.me link to /expo?ref=share
 *   X-12 kiosk: the QR (/expo/qr.png) only with kiosk on; 8 s step, loop, scene 5 auto-answer in the source
 *   X-13 challenge: the button only with a mock href; scene 5 is client-only (no fetch / action / DB call in the story)
 *   X-14 role tiles: icon tiles with no visible placeholder label while images are null; an image renders with its alt
 *   X-15 no emoji in the copy or story; no nav / footer / sitemap link to /expo
 *   X-16 (owner 5 Dec 2026) without EXPO_CHALLENGE_MOCK_ID no challenge text at all in the story (no "challenge",
 *       no question count / minutes, no "beat", no leaderboard; still 10 scenes); with it the challenge heading,
 *       length and button; scene 9 carries the day-planner line under the "Coming next" label, never without it
 *   N-1…N-10 negative controls (each must FAIL): noindex dropped; reduced-motion block removed; a second "Live" exam;
 *        Hindi claimed below the bar; a pilot number without "pilot"; an earn rule without "Example"; a form in fallback
 *        mode; the site header in the layout; an external script; Memory Lock "Coming soon" dropped while off
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

const h = React.createElement;
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href: String(href), ...p }, children) },
  'next/image': { __esModule: true, default: ({ src, alt, fill, sizes, priority, ...p }) => h('img', { src: String(src), alt, ...p }) },
  '@/app/(expo)/expo/actions': { beginExpoFeedback: async () => {}, submitExpoFeedback: async () => ({ ok: true, message: '' }) },
};
/** per-run source overrides (negative controls): repo-relative path → source */
let OVERRIDE = {};
function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const code = src ?? OVERRIDE[rel] ?? read(rel);
  const js = ts.transpileModule(code, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(STUBS, id)) return STUBS[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand);
    }
    if (id === 'server-only') return {};
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const safe = (name, fn) => {
  try {
    fn();
  } catch (e) {
    check(name, false, e && e.message ? e.message : e);
  }
};

const F = {
  page: 'app/(expo)/expo/page.tsx',
  layout: 'app/(expo)/layout.tsx',
  css: 'app/(expo)/expo/expo.css',
  story: 'components/expo/expo-story.tsx',
  form: 'components/expo/feedback-form.tsx',
  config: 'lib/expo/config.ts',
  copy: 'content/expo/copy.ts',
  roles: 'content/expo/roles.ts',
  seo: 'lib/seo/private-routes.ts',
  next: 'next.config.ts',
};
const SHARE = `https://wa.me/?text=${encodeURIComponent('I saw Courage Library at AI NEXUS 2026. Every mock becomes a lesson. Try it: https://couragelibrary.in/expo?ref=share')}`;
const FACTS = {
  hindiLive: false,
  exams: [
    { label: 'SSC CGL', live: true },
    { label: 'SSC GD', live: false },
    { label: 'Railway', live: false },
    { label: 'Police', live: false },
    { label: 'Banking', live: false },
  ],
  cglLive: true,
  memoryLockLive: true,
  featured: [
    { outlet: 'Hypetrics Forward Tracker', date: '6 Sep 2026' },
    { outlet: 'Founders Jockey', date: '14 Oct 2026' },
  ],
  challenge: null,
};
const props = (over = {}) => ({
  kiosk: false,
  challengeHref: '/mock-tests/00000000-0000-4000-8000-000000000001',
  feedback: { kind: 'fallback', url: 'https://forms.example.org/expo' },
  shareHref: SHARE,
  refCode: 'booth',
  ...over,
  facts: { ...FACTS, ...(over.facts || {}) },
});
const render = (over, overrides = {}) => {
  OVERRIDE = overrides;
  try {
    return renderToStaticMarkup(h(loadTs(F.story).ExpoStory, props(over)));
  } finally {
    OVERRIDE = {};
  }
};
const scene = (html, n) => {
  const m = new RegExp(`<section[^>]*data-scene="${n}"[^>]*>([\\s\\S]*?)</section>`).exec(html);
  return m ? m[0] : '';
};
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

// ---------------------------------------------------------------- X-1
safe('X-1', () => {
  const X = loadTs(F.config);
  const why = [];
  for (const [v, want] of [['ainexus', 'ainexus'], ['booth', 'booth'], ['share', 'share'], ['a_b-9', 'a_b-9'], [['booth', 'x'], 'booth'], ['BOOTH', null], [' booth', null], ['', null], ['x'.repeat(33), null], ['a.b', null], [undefined, null], ['<script>', null]]) {
    if (X.sanitizeExpoRef(v) !== want) why.push(`ref ${JSON.stringify(v)}`);
  }
  for (const r of X.EXPO_KNOWN_REFS) if (X.sanitizeExpoRef(r) !== r) why.push(`known ref ${r} rejected`);
  if (!X.EXPO_KNOWN_REFS.includes('booth')) why.push('booth is not a known ref');
  for (const [v, want] of [['kiosk', true], [['kiosk'], true], ['KIOSK', false], ['kiosk ', false], ['', false], [undefined, false], ['1', false]]) {
    if (X.isExpoKiosk(v) !== want) why.push(`kiosk ${JSON.stringify(v)}`);
  }
  if (X.expoChallengeMockId({ EXPO_CHALLENGE_MOCK_ID: 'nope' }) !== null) why.push('bad mock id accepted');
  if (X.expoChallengeHref('00000000-0000-4000-8000-000000000001') !== '/mock-tests/00000000-0000-4000-8000-000000000001') why.push('challenge href');
  if (X.expoFeedbackFallbackUrl({ EXPO_FEEDBACK_FALLBACK_URL: 'http://x.org' }) !== null) why.push('http fallback accepted');
  if (X.expoFeedbackFallbackUrl({ EXPO_FEEDBACK_FALLBACK_URL: `https://u:p${'@'}x.org` }) !== null) why.push('credentials accepted');
  if (X.expoFeedbackMode({}, true).kind !== 'form' || X.expoFeedbackMode({ EXPO_FEEDBACK_FALLBACK_URL: 'https://x.org/f' }, false).kind !== 'fallback' || X.expoFeedbackMode({}, false).kind !== 'share-only') why.push('feedback mode');
  if (X.EXPO_SHARE_URL !== 'https://couragelibrary.in/expo?ref=share') why.push('share url');
  check('X-1 config: refs (ainexus / booth / share), ?mode=kiosk exactly, challenge id, fallback URL, feedback mode', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-2
function layoutWhy(layoutSrc, html) {
  const why = [];
  if (/AppShell|SiteHeader|SiteFooter|PublicShell|components\/shell|components\/nav|components\/footer|landing-v1\/(header|footer)/.test(layoutSrc)) why.push('the layout imports a site shell / header / footer');
  if (/<header|<footer|<nav/.test(html)) why.push('header / footer / nav in the story markup');
  return why;
}
safe('X-2', () => {
  const why = layoutWhy(code(read(F.layout)), render());
  if (fs.existsSync(path.join(ROOT, 'app/(site)/expo'))) why.push('app/(site)/expo still exists');
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const pages = walk('app').filter((f) => /(^|\/)expo\/page\.tsx$/.test(f));
  if (pages.join() !== F.page) why.push(`expo pages: ${pages.join(', ')}`);
  check('X-2 own layout: app/(expo) without AppShell / header / footer; no (site)/expo; no header / footer / nav in the markup', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-3
safe('X-3', () => {
  const html = render();
  const why = [];
  for (let n = 1; n <= 10; n++) {
    const tag = [...html.matchAll(/<section[^>]*data-scene="(\d+)"[^>]*>/g)].find((m) => m[1] === String(n));
    if (!tag) why.push(`scene ${n} missing`);
    else {
      if (n === 1 && /\shidden=""/.test(tag[0])) why.push('scene 1 hidden');
      if (n > 1 && !/\shidden=""/.test(tag[0])) why.push(`scene ${n} visible on first paint`);
      if (!tag[0].includes(`aria-labelledby="xp-h${n}"`) || !new RegExp(`<h2 id="xp-h${n}"`).test(html)) why.push(`scene ${n} label`);
    }
  }
  if ((html.match(/data-scene="/g) || []).length !== 10) why.push('not exactly 10 scenes');
  const bars = (/<ol class="xp-bars"[^>]*>([\s\S]*?)<\/ol>/.exec(html) || [])[1] || '';
  if ((bars.match(/<li/g) || []).length !== 10) why.push('not 10 progress bars');
  if (!/<button type="button" class="xp-skip"[^>]*data-expo-skip=""[^>]*>Skip</.test(html)) why.push('no Skip button');
  if (!/aria-live="polite" data-expo-live="">Scene 1 of 10</.test(html)) why.push('no aria-live scene announcement');
  if ((html.match(/<h1/g) || []).length !== 1 || !/<h1 class="xp-sr">The Courage Story<\/h1>/.test(html)) why.push('one hidden h1');
  if (!/Mock after mock\.[\s\S]*Still stuck\?/.test(scene(html, 1))) why.push('scene 1 headline');
  check('X-3 10 scenes, scene 1 first, 10 bars, Skip, aria-live, labelled scenes', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-4 … X-7 (honesty)
function examWhy(html) {
  const why = [];
  const chips = [...scene(html, 3).matchAll(/<li class="xp-exam[^"]*" data-expo-exam="(\w+)">([^<]*)<i>([^<]*)<\/i>/g)];
  if (chips.length !== 5) why.push(`${chips.length} exam chips`);
  for (const [, kind, label, status] of chips) {
    if (status === 'Live' && label !== 'SSC CGL') why.push(`${label} called Live`);
    if (status !== 'Live' && status !== 'Coming soon') why.push(`${label}: ${status}`);
    if ((kind === 'live') !== (status === 'Live')) why.push(`${label} kind`);
  }
  if ((text(html).match(/\bLive\b/g) || []).length > 1) why.push('"Live" more than once');
  return why;
}
safe('X-4', () => {
  const why = [...examWhy(render())];
  const off = render({ facts: { exams: FACTS.exams.map((e) => ({ ...e, live: false })), cglLive: false } });
  if (/<i>Live<\/i>/.test(off)) why.push('Live shown when CGL is not live');
  const page = read(F.page);
  if (!/c\.slug === "ssc-cgl" && cglLive/.test(page) || !/liveExamSlugs\.includes\("ssc-cgl"\)/.test(page) || !/loadNavLive\(\)/.test(page)) why.push('page: Live is not CGL-only from the live-category read');
  const chipsCfg = loadTs(F.roles).EXPO_EXAM_CHIPS;
  if (chipsCfg.filter((c) => c.slug).map((c) => c.slug).join() !== 'ssc-cgl') why.push('a chip other than CGL has a slug');
  check('X-4 honesty: only SSC CGL may read "Live" (from the live-category read); every other exam "Coming soon"', !why.length, why.join('; '));
});

function hindiWhy(htmlOff, htmlOn) {
  const why = [];
  const off = text(scene(htmlOff, 3) + scene(htmlOff, 8));
  if (/English \+ हिंदी|English and हिंदी/.test(off)) why.push('Hindi claimed below the bar');
  if (!/हिंदी on the way/.test(text(scene(htmlOff, 3))) || !/हिंदी on the way/.test(text(scene(htmlOff, 8)))) why.push('"हिंदी on the way" missing');
  if (!/English \+ हिंदी/.test(text(scene(htmlOn, 3)))) why.push('no claim above the bar');
  return why;
}
safe('X-5', () => {
  const why = hindiWhy(render({ facts: { hindiLive: false } }), render({ facts: { hindiLive: true } }));
  const page = read(F.page);
  if (!/import \{ hindiClaimLive \} from "@\/lib\/landing\/hindi-claim"/.test(page) || !/hindiLive: hindiClaimLive\(hindi\)/.test(page)) why.push('page does not use the L-11 helper');
  check('X-5 honesty: Hindi via the L-11 helper — "हिंदी on the way" below 10 lessons, "English + हिंदी" above', !why.length, why.join('; '));
});

function coinWhy(html, copy) {
  const why = [];
  const s7 = scene(html, 7);
  const t = text(s7);
  for (const need of ['Example', 'Store opens soon', 'no cash value']) if (!t.includes(need)) why.push(`scene 7 lacks "${need}"`);
  for (const sentence of text(html).split(/(?<=\.)\s/)) if (/\b127\b|\b161\b/.test(sentence) && !/pilot/i.test(sentence)) why.push(`pilot number without "pilot": ${sentence.trim()}`);
  for (const r of copy.EXPO_COPY.s7.earn) {
    const decided = r.value === '+20' && r.label === 'Finish a mock';
    if (!decided && !r.example) why.push(`earn rule ${r.value} without "Example"`);
  }
  for (const row of [...s7.matchAll(/<li><span>([\s\S]*?)<\/span><b>([^<]*)<\/b><\/li>/g)]) {
    if (row[2] !== '+20' && !/>Example</.test(row[1])) why.push(`rendered rule ${row[2]} without "Example"`);
  }
  return why;
}
safe('X-6', () => {
  const why = coinWhy(render(), loadTs(F.copy));
  check('X-6 honesty: coins "Example" / "Store opens soon" / "no cash value"; pilot numbers say "pilot"; only +20 (decision #85) without "Example"', !why.length, why.join('; '));
});

function mlWhy(htmlOff, htmlOn) {
  const why = [];
  if (!/data-expo-ml-soon="">Coming soon</.test(scene(htmlOff, 6))) why.push('no "Coming soon" with Memory Lock off');
  if (/data-expo-ml-soon/.test(scene(htmlOn, 6))) why.push('"Coming soon" with Memory Lock on');
  return why;
}
safe('X-7', () => {
  const on = render();
  const why = mlWhy(render({ facts: { memoryLockLive: false } }), on);
  const days = [...scene(on, 6).matchAll(/xp-days__label">([^<]*)</g)].map((m) => m[1]).join();
  if (days !== 'Day 1,Day 3,Day 7,Day 14') why.push(`days ${days}`);
  if (/Day 21/.test(read(F.copy) + read(F.story))) why.push('Day 21');
  const toast = (/class="xp-toast">([^<]*)</.exec(on) || [])[1] || '';
  if (!/counted/.test(toast) || /record/i.test(toast)) why.push(`toast: ${toast}`);
  const s5 = scene(render({}, {}), 5);
  if (/Learn: Successive/.test(s5)) why.push('learn card before an answer');
  const copySrc = read(F.copy);
  if (!/learnP: "Example lesson/.test(copySrc) || !/lessonSmall: "Example lesson"/.test(copySrc)) why.push('lesson not labelled "Example lesson"');
  if (loadTs(F.roles).EXPO_SUCCESSIVE_LESSON_HREF !== null) why.push('a learn link is set (owner: no published lesson yet)');
  const s9on = text(scene(on, 9));
  const s9off = text(scene(render({ facts: { cglLive: false } }), 9));
  if (!/50\+ Designed to scale to 50\+ government exams\. SSC CGL is live today\./.test(s9on) || !/SSC CGL opens soon\./.test(s9off)) why.push('scene 9 goal line');
  const len0 = text(scene(on, 10));
  const len1 = text(scene(render({ facts: { challenge: { questions: 5, minutes: 10, free: true } } }), 10));
  if (/questions|min\b/.test(len0) || !/Free, 5 questions, 10 min\./.test(len1)) why.push('challenge length not from data');
  if (/10 minutes|Free, 10/.test(copySrc)) why.push('a fixed challenge length in the copy');
  check('X-7 honesty: Memory Lock "Coming soon" per flag; Day 1/3/7/14; toast "counted"; "Example lesson", no link; 50+ as a goal; length from data', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-8
const noindexOk = (page, seo) => /constructMetadata\(\{[^}]*noIndex: true[^}]*\}\)/.test(page) && seo.includes('"/expo/:path*"');
safe('X-8', () => {
  const why = [];
  if (!noindexOk(read(F.page), read(F.seo))) why.push('noindex');
  const nc = read(F.next);
  if (!/source: "\/\(\.\*\)",\s*headers: \[[\s\S]*?key: "X-Frame-Options",\s*value: "DENY"/.test(nc)) why.push('X-Frame-Options DENY on every route');
  check('X-8 noindex (metadata + X-Robots-Tag list) and X-Frame-Options DENY', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-9
function scriptWhy(htmls, src) {
  const why = [];
  for (const html of htmls) {
    if (/<script|gtag|googletagmanager|analytics|plausible|clarity|posthog|mixpanel/i.test(html)) why.push('a script / tracker in the markup');
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(html)) why.push('an e-mail in the markup');
    if (/href="\/admin/.test(html)) why.push('an /admin link');
    for (const m of html.matchAll(/(?:href|src)="(https?:[^"]+)"/g)) if (!/^https:\/\/wa\.me\/\?text=/.test(m[1]) && m[1] !== 'https://forms.example.org/expo') why.push(`external URL ${m[1]}`);
  }
  if (/next\/script|<script|gtag|analytics|posthog|document\.cookie|localStorage|sessionStorage|cookies\(\)|fetch\(/.test(src)) why.push('script / analytics / cookie / storage / fetch in page or story');
  if (/framer-motion|gsap|react-spring|lottie|@react-spring|motion\/react/.test(src + read(F.css))) why.push('an animation library');
  return why;
}
safe('X-9', () => {
  const htmls = [render(), render({ feedback: { kind: 'share-only' }, kiosk: true }), render({ feedback: { kind: 'form' } })];
  const why = scriptWhy(htmls, code(read(F.page)) + code(read(F.story)));
  check('X-9 no external script, analytics, tracker, cookie, storage or fetch; only wa.me + the fallback link leave the site', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-10
function motionWhy(css) {
  const why = [];
  const rm = /@media \(prefers-reduced-motion: reduce\) \{\s*\.xp \*,\s*\.xp \*::before,\s*\.xp \*::after \{\s*animation: none !important;\s*transition: none !important;\s*\}\s*\}/.test(css);
  if (!rm) why.push('reduced-motion block');
  const TO_OK = new Set(['xp-draw', 'xp-coin-spin', 'xp-fill']); // to = the normal state (dashoffset 0 / a full turn / full bar)
  for (const m of css.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)) {
    if (!/\bfrom \{/.test(m[2])) why.push(`${m[1]} has no from`);
    if (/\bto \{/.test(m[2]) && !TO_OK.has(m[1])) why.push(`${m[1]} ends in a "to" state`);
  }
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i.test(body)) why.push('a colour literal');
  for (const m of body.matchAll(/font(?:-size)?:[^;]*?\b(\d+(?:\.\d+)?)px/g)) if (Number(m[1]) < 12) why.push(`text ${m[1]}px`);
  return why;
}
safe('X-10', () => {
  const why = motionWhy(read(F.css));
  check('X-10 reduced motion: from-state keyframes, the reduced-motion block; tokens only; text ≥ 12 px; no animation library', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-11
function feedbackWhy(renderFn) {
  const why = [];
  const fb = scene(renderFn({ feedback: { kind: 'fallback', url: 'https://forms.example.org/expo' } }), 10);
  if (/<form|<input|<textarea|data-expo-feedback-form/.test(fb)) why.push('a form in fallback mode');
  if (!/<a class="xp-btn xp-btn--g" href="https:\/\/forms\.example\.org\/expo" target="_blank" rel="noopener noreferrer" data-expo-fallback="">/.test(fb)) why.push('fallback link');
  const so = scene(renderFn({ feedback: { kind: 'share-only' } }), 10);
  if (/<form|<input|data-expo-fallback/.test(so) || !/Tell our presenters/.test(so)) why.push('share-only');
  const fm = scene(renderFn({ feedback: { kind: 'form' } }), 10);
  if (!/data-expo-feedback-form=""/.test(fm) || !/name="website"/.test(fm)) why.push('form mode without the FEEDBACK-1 form + honeypot');
  for (const s of [fb, so, fm]) if (!s.includes(`href="${SHARE.replace(/&/g, '&amp;')}"`) || !/data-expo-share=""/.test(s)) why.push('WhatsApp share');
  return why;
}
safe('X-11', () => {
  const why = feedbackWhy((o) => render(o));
  const src = read(F.form);
  const order = ['F.ratingQ', 'F.roleQ', 'F.likedQ', 'F.useQ', 'F.commentQ'].map((k) => src.indexOf(k));
  if (order.some((i, k) => i < 0 || (k && i < order[k - 1]))) why.push('form order is not rating, who, liked, use, comment');
  if (!/from "@\/app\/\(expo\)\/expo\/actions"/.test(src)) why.push('form action path');
  check('X-11 feedback: the form only in form mode (spec order); fallback link / presenters line otherwise; plain wa.me share', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-12, X-13, X-14
safe('X-12', () => {
  const why = [];
  if (/data-expo-qr|qr\.png/.test(render())) why.push('QR without kiosk');
  const k = render({ kiosk: true });
  if (!/<img src="\/expo\/qr\.png" alt="QR code: open this story on your phone"[^>]*data-expo-qr=""/.test(k)) why.push('no QR in kiosk scene 10');
  if (!/data-kiosk=""/.test(k)) why.push('kiosk flag');
  if (!fs.existsSync(path.join(ROOT, 'public/expo/qr.png'))) why.push('public/expo/qr.png missing');
  const s = read(F.story);
  if (!/KIOSK_STEP_MS = 8000/.test(s) || !/idx === LAST \? 0 : idx \+ 1/.test(s) || !/idx === 4 \? setTimeout\(\(\) => setAnswer/.test(s)) why.push('kiosk step / loop / scene 5 auto-answer');
  if (!/const kiosk = isExpoKiosk\(sp\.mode\)/.test(read(F.page))) why.push('page kiosk flag');
  check('X-12 kiosk: QR only in kiosk; 8 s step, loop, scene 5 auto-answer', !why.length, why.join('; '));
});
const NO_CHALLENGE = /challenge|questions|\bmin\b|minutes|\bbeat\b|leaderboard|\brank|Your result/i; // scene 1's "aspirant knows this" is not challenge text
const challengeWhy = (r) => {
  const why = [];
  const off = r({ challengeHref: null, facts: { challenge: { questions: 5, minutes: 10, free: true } } });
  const offText = text(off);
  if (/data-expo-challenge|data-expo-length/.test(off)) why.push('challenge button / length without a mock');
  // scene 10 carries no challenge wording at all; elsewhere (scene 8 "lessons and questions", scene 1 "aspirant")
  // only the challenge-specific words are banned
  const hit = text(scene(off, 10)).match(NO_CHALLENGE) || offText.match(/challenge|leaderboard|beat/i);
  if (hit) why.push(`challenge text without a mock: "${hit[0]}"`);
  if ((off.match(/data-scene="/g) || []).length !== 10) why.push('scene count changed');
  if (!/Now it's your turn\./.test(text(scene(off, 10))) || !/data-expo-open=""/.test(off)) why.push('scene 10 opening without a mock');
  const on = r({ facts: { challenge: { questions: 5, minutes: 10, free: true } } });
  if (!/Take today's SSC CGL challenge\./.test(text(scene(on, 10))) || !/Free, 5 questions, 10 min\./.test(text(on))) why.push('challenge heading / length with a mock');
  if (/data-expo-open/.test(on)) why.push('opening line next to the challenge');
  return why;
};
const NEXT_LINE = 'Courage Library plans your day — what to study, what you finished, what moves to tomorrow.';
const nextWhy = (html) => {
  const why = [];
  const m = /<p class="xp-next[^"]*" data-expo-next="">([\s\S]*?)<\/p>/.exec(scene(html, 9));
  if (!m) return ['no coming-next line in scene 9'];
  if (!/^<span class="xp-tag xp-tag--soon">Coming next<\/span>/.test(m[1])) why.push('coming-next line without its "Coming next" label first');
  if (text(m[1]).trim() !== `Coming next ${NEXT_LINE}`) why.push(`coming-next text: ${text(m[1]).trim()}`);
  if ((text(html).match(/plans your day/g) || []).length !== 1) why.push('the planner line appears outside its labelled block');
  return why;
};
safe('X-16', () => {
  const why = [...challengeWhy((o) => render(o)), ...nextWhy(render())];
  if (/leaderboard|beat an SSC/i.test(code(read(F.copy)) + code(read(F.story)))) why.push('leaderboard / "beat" text in the copy or story');
  check('X-16 no challenge text without a mock (still 10 scenes); challenge only with one; "Coming next" day-planner line in scene 9', !why.length, why.join('; '));
});

safe('X-13', () => {
  const why = [];
  if (/data-expo-challenge/.test(render({ challengeHref: null }))) why.push('challenge button without a mock');
  if (!/<a href="\/mock-tests\/00000000-0000-4000-8000-000000000001" class="xp-btn xp-btn--b[^"]*" data-expo-challenge="">Start the challenge</.test(render())) why.push('challenge button');
  if (!/challengeHref=\{mockId \? expoChallengeHref\(mockId\) : null\}/.test(read(F.page))) why.push('page hides the button without a mock');
  const s = read(F.story);
  if (/\.(insert|update|upsert|delete|rpc)\(|fetch\(|"use server"|submitExpo|beginExpo/.test(s)) why.push('scene 5 / story calls the server');
  const s5 = scene(render(), 5);
  if ((s5.match(/data-expo-option="/g) || []).length !== 4 || /<form/.test(s5)) why.push('scene 5 options');
  check('X-13 challenge button only with a mock; scene 5 client-only (no attempt row, no request)', !why.length, why.join('; '));
});
safe('X-14', () => {
  const why = [];
  const s9 = scene(render(), 9);
  if ((s9.match(/class="xp-role__icon"/g) || []).length !== 4) why.push('4 icon tiles');
  if (/placeholder|image here|photo/i.test(text(s9))) why.push('a visible placeholder label');
  const R = loadTs(F.roles);
  if (R.EXPO_ROLES.map((r) => r.label).join('|') !== 'SSC officer|Army & Defence|Police|Railway & Banking') why.push('roles');
  const rolesSrc = read(F.roles).replace(/image: null/, 'image: { src: "/expo/roles/ssc.webp", alt: "An SSC officer at work" }');
  const withImg = scene(render({}, { [F.roles]: rolesSrc }), 9);
  if (!/<img src="\/expo\/roles\/ssc\.webp" alt="An SSC officer at work"/.test(withImg)) why.push('image tile');
  check('X-14 role tiles: icons while images are null (no placeholder label); a configured image renders with its alt', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- X-15
safe('X-15', () => {
  const why = [];
  const EMOJI = /\p{Extended_Pictographic}/u;
  for (const f of [F.copy, F.story, F.roles, F.form, 'content/expo/feedback-copy.ts']) if (EMOJI.test(read(f).replace(/[✓★→·]/g, ''))) why.push(`emoji in ${f}`);
  const dirs = ['components/nav', 'components/footer', 'content/nav', 'content/footer', 'components/landing-v1', 'lib/nav', 'lib/site'];
  const walk = (d) => (fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`])) : []);
  const hits = [...dirs.flatMap(walk), 'app/sitemap.ts', 'app/robots.ts'].filter((f) => /\.(ts|tsx)$/.test(f) && /["'`]\/expo\b/.test(read(f)));
  if (hits.length) why.push(`links to /expo: ${hits.join(', ')}`);
  check('X-15 no emoji; no nav / footer / sitemap link to /expo', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- negative controls
const mustFail = (name, failedAsItMust) => check(`${name} (negative control fails as it must)`, failedAsItMust === true);
safe('N-1', () => mustFail('N-1 noindex dropped', !noindexOk(read(F.page).replace('noIndex: true', 'noIndex: false'), read(F.seo))));
safe('N-2', () => mustFail('N-2 reduced-motion block removed', motionWhy(read(F.css).replace('animation: none !important;', '')).length > 0));
safe('N-3', () => mustFail('N-3 a second "Live" exam', examWhy(render({ facts: { exams: FACTS.exams.map((e, i) => ({ ...e, live: i < 2 })) } })).length > 0));
safe('N-4', () => {
  const copy = read(F.copy).replace('(hindiLive ? "English + हिंदी" : "English · हिंदी on the way")', '(hindiLive ? "English + हिंदी" : "English + हिंदी")');
  mustFail('N-4 Hindi claimed below the bar', hindiWhy(render({ facts: { hindiLive: false } }, { [F.copy]: copy }), render({ facts: { hindiLive: true } })).length > 0);
});
safe('N-5', () => {
  const copy = read(F.copy).replace('cohortLine: "In our pilot, 127 of 161 students earned coins."', 'cohortLine: "127 of 161 students earned coins."');
  OVERRIDE = { [F.copy]: copy };
  const C = loadTs(F.copy);
  OVERRIDE = {};
  mustFail('N-5 a pilot number without "pilot"', coinWhy(render({}, { [F.copy]: copy }), C).length > 0);
});
safe('N-6', () => {
  const copy = read(F.copy).replace('{ label: "7-day streak", value: "+50", example: true }', '{ label: "7-day streak", value: "+50", example: false }');
  OVERRIDE = { [F.copy]: copy };
  const C = loadTs(F.copy);
  OVERRIDE = {};
  mustFail('N-6 an earn rule without "Example"', coinWhy(render({}, { [F.copy]: copy }), C).length > 0);
});
safe('N-7', () => {
  const story = read(F.story).replace('{feedback.kind === "form" ? (', '{true ? (');
  mustFail('N-7 a form in fallback mode', feedbackWhy((o) => render(o, { [F.story]: story })).length > 0);
});
safe('N-8', () => mustFail('N-8 the site header in the layout', layoutWhy('import { AppShell } from "@/components/shell/app-shell";\nexport default function L({ children }) { return <AppShell>{children}</AppShell>; }', render()).length > 0));
safe('N-9', () => {
  const story = read(F.story).replace('<h1 className="xp-sr">', '<script src="https://cdn.example.com/t.js" />\n      <h1 className="xp-sr">');
  mustFail('N-9 an external script', scriptWhy([render({}, { [F.story]: story })], story).length > 0);
});
safe('N-10', () => {
  const story = read(F.story).replace('{!facts.memoryLockLive && (', '{false && (');
  mustFail('N-10 Memory Lock "Coming soon" dropped while off', mlWhy(render({ facts: { memoryLockLive: false } }, { [F.story]: story }), render()).length > 0);
});

safe('N-11', () => {
  const story = read(F.story).replace('a={challengeHref ? C.s10.h2a : C.s10.h2aOpen}', 'a={C.s10.h2a}').replace('b={challengeHref ? C.s10.h2b : C.s10.h2bOpen}', 'b={C.s10.h2b}');
  mustFail('N-11 the challenge heading without a mock', challengeWhy((o) => render(o, { [F.story]: story })).length > 0);
});
safe('N-12', () => {
  const story = read(F.story).replace('<span className="xp-tag xp-tag--soon">{C.s9.nextTag}</span>', '');
  mustFail('N-12 the day-planner line without "Coming next"', nextWhy(render({}, { [F.story]: story })).length > 0);
});

console.log(`\nEXPO-2: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
