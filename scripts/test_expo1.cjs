#!/usr/bin/env node
/**
 * EXPO-1 /expo "Courage Story" (AI NEXUS 2026) — offline gate EXPO-1 (no network, no DB). UI only.
 *   E-1 config: ?ref pattern (^[a-z0-9_-]{1,32}$, no folding), EXPO_CHALLENGE_MOCK_ID (UUID or null → /mock-tests),
 *       EXPO_FEEDBACK_FALLBACK_URL (https only, no credentials, ≤ 500 chars) → scene 8 mode
 *   E-2 all 8 scenes render (data-scene 1…8); scene 1 visible, 2–8 hidden; 8 progress segments; Skip; no Back on scene 1
 *   E-3 fallback mode: scene 8 shows "Send feedback" → the fallback URL (new tab, noopener) and NO form / input;
 *       share-only mode: no feedback link; WhatsApp share → wa.me with https://couragelibrary.in/expo?ref=share
 *   E-4 pilot numbers: final values in the server markup (161 · 79% · 38,760 · 10.4K) with "Pilot results · earlier system"
 *   E-5 reduced motion: every keyframe animates FROM a state TO the normal one (no `to {}` end state that differs), the
 *       prefers-reduced-motion block removes every animation and transition; no colour literal in expo.css
 *   E-6 noindex: metadata noIndex: true AND "/expo/:path*" in the SEO-1 X-Robots-Tag list
 *   E-7 no PII / admin / analytics: markup has no e-mail, no /admin link, no <script>, no tracker; the page sets no cookie
 *   E-8 no DB write: no insert / update / upsert / delete / rpc in the EXPO-1 files
 *   E-9 scene 2: with samples → the landing TryQuestion inside .lp; with none → the "Try a real mock" panel
 *   E-10 scene 7: Challenge href from the config; leaderboard rows only from data; empty state text
 *   E-11 no nav / footer / sitemap link to /expo
 *   E-12 landing unchanged: TryQuestion without onAnswer renders exactly as before; the landing passes no onAnswer
 *   N-1…N-4 negative controls (each must FAIL): noindex dropped; reduced-motion block removed; a colour literal; a form in
 *       fallback mode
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
  '@/app/(site)/expo/actions': { beginExpoFeedback: async () => {}, submitExpoFeedback: async () => ({ ok: true, message: '' }) },
};
function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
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
  page: 'app/(site)/expo/page.tsx',
  css: 'app/(site)/expo/expo.css',
  story: 'components/expo/expo-story.tsx',
  config: 'lib/expo/config.ts',
  copy: 'content/expo/copy.ts',
  try: 'components/landing-v1/try-question.tsx',
  landing: 'components/landing-v1/landing-page.tsx',
  seo: 'lib/seo/private-routes.ts',
};
const EN = loadTs('content/landing-page/en.ts').LANDING_EN;
const SAMPLE = {
  id: '00000000-0000-4000-8000-000000000001',
  text: 'What is 2 + 3?',
  options: [
    { key: 'A', text: '4' },
    { key: 'B', text: '5' },
  ],
  correct: 'B',
  explanation: 'Add the two numbers.',
  topic: { name: 'Simple Arithmetic', learnHref: '/learn/quantitative-aptitude/arithmetic' },
  subject: 'quantitative-aptitude',
};
const SHARE = `https://wa.me/?text=${encodeURIComponent('See how Courage Library turns every mock into a lesson: https://couragelibrary.in/expo?ref=share')}`;
const props = (over = {}) => ({
  samples: [],
  tryCopy: EN.tryQ,
  challengeHref: '/mock-tests',
  leaderboard: [],
  leaderboardHref: null,
  feedback: { kind: 'fallback', url: 'https://forms.example.org/expo' },
  shareHref: SHARE,
  refCode: 'ainexus',
  ...over,
});
const renderWith = (storySrc, over) => renderToStaticMarkup(h(loadTs(F.story, storySrc).ExpoStory, props(over)));
const render = (over) => renderWith(undefined, over);
const sceneHtml = (html, n) => {
  const m = new RegExp(`<section[^>]*data-scene="${n}"[^>]*>([\\s\\S]*?)</section>`).exec(html);
  return m ? m[0] : '';
};

// ---------------------------------------------------------------- E-1
safe('E-1', () => {
  const X = loadTs(F.config);
  const why = [];
  for (const [v, want] of [['ainexus', 'ainexus'], ['share', 'share'], ['qa', 'qa'], ['a_b-9', 'a_b-9'], [['ainexus', 'x'], 'ainexus'], ['AINEXUS', null], [' ainexus', null], ['', null], ['x'.repeat(33), null], ['a.b', null], [undefined, null], [42, null], ['<script>', null]]) {
    if (X.sanitizeExpoRef(v) !== want) why.push(`ref ${JSON.stringify(v)} → ${X.sanitizeExpoRef(v)}`);
  }
  const id = 'A1B2C3D4-0000-4000-8000-00000000000F';
  if (X.expoChallengeMockId({ EXPO_CHALLENGE_MOCK_ID: id }) !== id.toLowerCase()) why.push('mock id not accepted');
  for (const bad of ['', 'abc', '1; drop', `${id}x`]) if (X.expoChallengeMockId({ EXPO_CHALLENGE_MOCK_ID: bad }) !== null) why.push(`mock id ${bad} accepted`);
  if (X.expoChallengeMockId({}) !== null) why.push('unset mock id not null');
  if (X.expoChallengeHref(null) !== '/mock-tests' || X.expoChallengeHref('x') !== '/mock-tests/x') why.push('challenge href');
  if (X.expoFeedbackFallbackUrl({ EXPO_FEEDBACK_FALLBACK_URL: 'https://forms.example.org/x' }) !== 'https://forms.example.org/x') why.push('https url refused');
  for (const bad of ['http://forms.example.org/x', 'javascript:alert(1)', 'https://u:p@example.org/', `https://example.org/${'a'.repeat(500)}`, 'not a url', '']) {
    if (X.expoFeedbackFallbackUrl({ EXPO_FEEDBACK_FALLBACK_URL: bad }) !== null) why.push(`fallback ${bad.slice(0, 30)} accepted`);
  }
  if (X.expoFeedbackMode({}).kind !== 'share-only') why.push('unset → share-only');
  if (X.expoFeedbackMode({ EXPO_FEEDBACK_FALLBACK_URL: 'https://a.example/f' }).kind !== 'fallback') why.push('set → fallback');
  if (X.EXPO_SHARE_URL !== 'https://couragelibrary.in/expo?ref=share') why.push('share url');
  if (/env\.NEXT_PUBLIC_/.test(read(F.config))) why.push('a NEXT_PUBLIC_ env in the expo config');
  check('E-1 config: ref pattern, Challenge mock id, fallback URL (https only), scene 8 mode', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- E-2 … E-4, E-7, E-9, E-10 (rendered)
function sceneChecks(html) {
  const why = [];
  for (let n = 1; n <= 8; n++) {
    const s = /<section[^>]*data-scene="(\d)"[^>]*>/g;
    const tag = [...html.matchAll(s)].find((m) => m[1] === String(n));
    if (!tag) why.push(`scene ${n} missing`);
    else if (n === 1 && /\shidden=""/.test(tag[0])) why.push('scene 1 hidden');
    else if (n > 1 && !/\shidden=""/.test(tag[0])) why.push(`scene ${n} visible on first paint`);
  }
  const segs = (/<ol class="xp-progress"[^>]*>([\s\S]*?)<\/ol>/.exec(html) || [])[1] || '';
  if ((segs.match(/<li/g) || []).length !== 8) why.push('progress is not 8 segments');
  if (!/data-expo-skip=""[^>]*>Skip</.test(html)) why.push('no Skip');
  if (/data-expo-back/.test(html)) why.push('Back on scene 1');
  if (!/<h1[^>]*>.*Mock after mock\..*Still stuck\?/.test(html)) why.push('scene 1 headline');
  return why;
}
safe('E-2', () => {
  const why = sceneChecks(render());
  check('E-2 all 8 scenes render; scene 1 visible, 2–8 hidden; 8 progress segments; Skip; no Back on scene 1', !why.length, why.join('; '));
});

function fallbackChecks(html) {
  const why = [];
  const s8 = sceneHtml(html, 8);
  if (!/data-feedback-mode="fallback"/.test(s8)) why.push('mode attr');
  if (!/<a [^>]*href="https:\/\/forms\.example\.org\/expo"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*data-expo-feedback-link=""[^>]*>Send feedback<\/a>/.test(s8)) why.push('Send feedback link');
  if (/<form|<input|<textarea|<select/i.test(html)) why.push('a form / input in fallback mode');
  if (!s8.includes(`href="${SHARE.replace(/&/g, '&amp;')}"`)) why.push('WhatsApp share href');
  if (!/Share with a friend on WhatsApp/.test(s8)) why.push('share label');
  return why;
}
safe('E-3', () => {
  const why = fallbackChecks(render());
  const so = sceneHtml(render({ feedback: { kind: 'share-only' } }), 8);
  if (/data-expo-feedback-link/.test(so) || !/data-feedback-mode="share-only"/.test(so)) why.push('share-only mode shows a feedback link');
  if (!/presenters at the table/.test(so)) why.push('share-only text');
  check('E-3 fallback mode: scene 8 "Send feedback" → fallback URL, no form; share-only: no link; WhatsApp share', !why.length, why.join('; '));
});

safe('E-4', () => {
  const s6 = sceneHtml(render(), 6);
  const why = [];
  if (!/data-expo-stats-label="">Pilot results · earlier system</.test(s6)) why.push('pilot label');
  for (const v of ['161', '79%', '38,760', '10.4K']) if (!new RegExp(`<span class="xp-sr">${v.replace('.', '\\.')}</span>`).test(s6)) why.push(`final value ${v}`);
  if (!/In our pilot, students earned coins/.test(s6) || !/Coming next: coins and a rewards store/.test(s6)) why.push('pilot framing text');
  const copy = read(F.copy);
  if (/currently|today we have|on our platform now/i.test(copy)) why.push('pilot numbers framed as current');
  check('E-4 pilot numbers: final values in the markup, labelled "Pilot results · earlier system"', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- E-5
function cssChecks(css) {
  const why = [];
  const rm = /@media \(prefers-reduced-motion: reduce\) \{\s*\.xp,\s*\.xp \*,\s*\.xp \*::before,\s*\.xp \*::after \{\s*animation: none !important;\s*transition: none !important;\s*\}\s*\}/.test(css);
  if (!rm) why.push('reduced-motion block');
  for (const m of css.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)) if (/\bto\s*\{|100%\s*\{/.test(m[2])) why.push(`@keyframes ${m[1]} sets an end state (the normal state must be the end state)`);
  if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/i.test(css)) why.push('colour literal');
  if (/prefers-color-scheme/.test(css)) why.push('prefers-color-scheme');
  if (/font-size:\s*(?:[0-9]|1[01])px/.test(css)) why.push('text below 12 px');
  return why;
}
safe('E-5', () => {
  const why = cssChecks(read(F.css));
  if (!/run=\{idx === 5 && !reduced\}/.test(read(F.story))) why.push('count-up runs under reduced motion');
  check('E-5 reduced motion: animations run from → normal state, reduced-motion removes all; tokens only', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- E-6
const noindexOk = (page, seo) => /constructMetadata\(\{[^}]*noIndex: true[^}]*\}\)/.test(page) && seo.includes('"/expo/:path*"');
safe('E-6', () => check('E-6 noindex: metadata noIndex: true and "/expo/:path*" in the X-Robots-Tag list', noindexOk(read(F.page), read(F.seo))));

// ---------------------------------------------------------------- E-7, E-8
safe('E-7', () => {
  const why = [];
  for (const html of [render(), render({ samples: [SAMPLE] }), render({ feedback: { kind: 'share-only' } })]) {
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(html)) why.push('an e-mail in the markup');
    if (/href="\/admin/.test(html)) why.push('an /admin link');
    if (/<script|gtag|googletagmanager|analytics|plausible|clarity/i.test(html)) why.push('a script / tracker');
  }
  const src = read(F.page) + read(F.story);
  if (/cookies\(\)|\.set\(|document\.cookie|localStorage|sessionStorage|fetch\(/.test(src)) why.push('cookie / storage / fetch in EXPO-1');
  if (/<audio|<video|new Audio/.test(src)) why.push('audio / video');
  check('E-7 no PII, admin link, script, tracker, cookie, storage or audio', !why.length, [...new Set(why)].join('; '));
});
safe('E-8', () => {
  const src = [F.page, F.story, F.config, F.copy].map(read).join('\n');
  check('E-8 no DB write in the EXPO-1 files', !/\.(insert|update|upsert|delete|rpc)\(/.test(src));
});

// ---------------------------------------------------------------- E-9, E-10
safe('E-9', () => {
  const why = [];
  const withQ = sceneHtml(render({ samples: [SAMPLE] }), 2);
  if (!/<div class="lp xp-try" data-expo-try="">[\s\S]*data-try-question="00000000-0000-4000-8000-000000000001"/.test(withQ)) why.push('TryQuestion not reused');
  if (/data-expo-try-panel/.test(withQ)) why.push('panel shown with samples');
  const none = sceneHtml(render(), 2);
  if (!/data-expo-try-panel=""/.test(none) || !/Try a real mock/.test(none)) why.push('panel missing with no samples');
  const s3 = sceneHtml(render(), 3);
  if (!/Example/.test(s3) || !/Saved to your Mistake Vault/.test(s3) || !/When you sign up/.test(s3)) why.push('scene 3 illustrative fallback');
  check('E-9 scene 2 reuses the landing TryQuestion (or the "Try a real mock" panel); scene 3 illustrative', !why.length, why.join('; '));
});
safe('E-10', () => {
  const why = [];
  const id = '/mock-tests/a1b2c3d4-0000-4000-8000-00000000000f';
  const ranked = sceneHtml(render({ challengeHref: id, leaderboard: [{ rank: 1, name: 'riya_s', score: 5, maxScore: 5 }], leaderboardHref: `${id}/leaderboard` }), 7);
  if (!new RegExp(`<a href="${id}"[^>]*data-expo-challenge=""`).test(ranked)) why.push('Challenge href');
  if (!/data-expo-board="ranked"/.test(ranked) || !/riya_s/.test(ranked) || !/5 \/ 5/.test(ranked)) why.push('ranked rows');
  const empty = sceneHtml(render(), 7);
  if (!/<a href="\/mock-tests"[^>]*data-expo-challenge=""/.test(empty)) why.push('unset → /mock-tests');
  if (!/data-expo-board="empty"/.test(empty) || !/Be the first on today&#x27;s leaderboard/.test(empty)) why.push('empty state');
  if (!/data-expo-later=""[^>]*>Maybe later — give feedback/.test(empty)) why.push('secondary CTA');
  const page = read(F.page);
  if (!/getTestLeaderboard\(mockId, null, null\)/.test(page) || !/slice\(0, 3\)/.test(page)) why.push('leaderboard not from the real reader');
  check('E-10 scene 7: Challenge href from config; leaderboard rows from data only; empty state', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- E-11, E-12
safe('E-11', () => {
  const dirs = ['components/nav', 'components/footer', 'content/nav', 'content/footer', 'components/landing-v1', 'lib/nav', 'lib/site'];
  const files = ['app/sitemap.ts', 'app/robots.ts'];
  const walk = (d) => (fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`])) : []);
  const hits = [...dirs.flatMap(walk), ...files].filter((f) => /\.(ts|tsx)$/.test(f) && /["'`]\/expo\b/.test(read(f)));
  check('E-11 no nav / footer / landing / sitemap link to /expo', !hits.length, hits.join(', '));
});
safe('E-12', () => {
  const T = loadTs(F.try);
  const a = renderToStaticMarkup(h(T.TryQuestion, { items: [SAMPLE], t: EN.tryQ }));
  const b = renderToStaticMarkup(h(T.TryQuestion, { items: [SAMPLE], t: EN.tryQ, onAnswer: () => {} }));
  const why = [];
  if (a !== b) why.push('onAnswer changes the markup');
  if (/onAnswer/.test(read(F.landing))) why.push('the landing passes onAnswer');
  if (!/onAnswer\?\.\(o\.key, q\)/.test(read(F.try))) why.push('optional call missing');
  check('E-12 landing TryQuestion unchanged without onAnswer; the landing passes none', !why.length, why.join('; '));
});

// ---------------------------------------------------------------- negative controls
const mustFail = (name, ok) => check(`${name} (negative control fails as it must)`, ok === false);
safe('N', () => {
  mustFail('N-1 noindex dropped', noindexOk(read(F.page).replace('noIndex: true', 'noIndex: false'), read(F.seo)));
  mustFail('N-2 reduced-motion block removed', cssChecks(read(F.css).replace('animation: none !important;', '')).length === 0);
  mustFail('N-3 colour literal', cssChecks(`${read(F.css)}\n.xp-x { color: #ff0000; }`).length === 0);
  const formSrc = read(F.story).replace('<p className="xp-note">{C.s8.sendNote}</p>', '<form><input name="x" /></form>');
  mustFail('N-4 a form in fallback mode', fallbackChecks(renderWith(formSrc)).length === 0);
});

console.log(`\nEXPO-1: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
