/**
 * SMOKE-HEADING-SYNC (owner, 2026-12-15 — batch #154 fix-forward): the headings the signed-in smoke expects must exist in
 * the code that renders each page.
 *
 * Why: ADMIN-UX-13 rebuilt /admin/support/flags into the shared "Reports & support" inbox, but
 * scripts/smoke/signed-in-smoke.cjs still expected "Community Discussion Moderation". Lanes never sign in live, so the
 * stale expectation surfaced only in the batch's final live dispatch (run 49368372732, SMOKE-ADMIN-PAGES). This offline
 * gate catches that class of drift before a push.
 *
 * Offline (no network, no DB, no build):
 *   S-01 every REQUIRED entry of signed-in-smoke.cjs that checks a heading (H(/…/)) is parsed; the count is pinned
 *   S-02 each entry's route resolves to exactly one page file (non-fixture route groups); redirecting routes follow a
 *        DOCUMENTED redirect whose source line is verified in the file that performs it
 *   S-03 the heading regex matches a text node or a string literal in the page or the components it imports (app/ and
 *        components/ only, comments stripped — lib/ is not followed, so a nav label cannot satisfy a page heading), or in a
 *        DOCUMENTED shared source (SHARED_SOURCES: the file and the reason)
 *   S-04 negative controls: a stale heading fails (the old flags heading, through the real parser); a heading from another
 *        page fails; a heading that is only in a comment fails; an undocumented redirect fails
 * Locator-only entries (an h1, a section, "a heading") are listed, not checked: they name no text.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SMOKE = 'scripts/smoke/signed-in-smoke.cjs';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

/** Smoke keys that are not routes: the page the smoke opens from a list (a dynamic segment). */
const KEY_ROUTE = {
  'mistake-detail': '/mistakes/[id]',
  'mock-result': '/mock-tests/[id]/result',
};
/** Routes the smoke opens that redirect: the target renders the heading. Each is verified in the file that redirects. */
const REDIRECTS = {
  '/premium': { to: '/pricing', file: 'next.config.ts', proof: 'source: "/premium", destination: "/pricing"' },
  '/admin/mock-tests/sections': { to: '/admin/mock-tests/patterns', file: 'lib/admin/nav-redirects.ts', proof: '{ from: "/admin/mock-tests/sections", to: "/admin/mock-tests/patterns" }' },
  '/admin/exams/knowledge': { to: '/admin/knowledge', file: 'lib/admin/knowledge-view.ts', proof: '"/admin/knowledge' },
  '/admin/lessons/legacy': { to: '/admin/lessons', file: 'app/(site)/admin/lessons/legacy/page.tsx', proof: 'redirect("/admin/lessons")' },
};
/**
 * Documented shared sources: a heading whose text lives outside the page's app/ + components/ import tree. Each entry
 * names the file and why; nothing else in lib/ counts.
 */
const SHARED_SOURCES = {
  // COINS-FREEZE: both pages render ONLY the paused notice; its text is the one constant in lib/coins/flag.ts
  '/store': ['lib/coins/flag.ts'],
  '/wallet': ['lib/coins/flag.ts'],
};
const MIN_HEADING_ENTRIES = 30;

/** REQUIRED entries of the smoke source: { key, label, re } for H(/…/) checks; locator-only keys separately. */
function parseRequired(src) {
  const start = src.indexOf('const REQUIRED = {');
  const end = src.indexOf('\n};', start);
  if (start < 0 || end < 0) throw new Error('REQUIRED block not found in ' + SMOKE);
  const block = src.slice(start, end);
  const headings = [];
  const locators = [];
  for (const line of block.split('\n')) {
    const k = /^\s*'([^']+)':\s*\[/.exec(line);
    if (!k) continue;
    const h = /\bH\(\/((?:[^/\\\n]|\\.)+)\/([a-z]*)\)/.exec(line);
    if (h) headings.push({ key: k[1], re: new RegExp(h[1], h[2]) });
    else locators.push(k[1]);
  }
  return { headings, locators };
}

let PAGE_INDEX = null;
/** every non-fixture page file, keyed by its route (route groups removed) */
function pageIndex() {
  if (PAGE_INDEX) return PAGE_INDEX;
  PAGE_INDEX = new Map();
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (/fixture/.test(e.name) || e.name === 'api' || e.name === 'node_modules') continue;
        walk(rel);
      } else if (e.name === 'page.tsx' || e.name === 'page.ts') {
        const route = '/' + rel.replace(/^app\//, '').replace(/\/page\.tsx?$/, '').split('/').filter((s) => !/^\(.*\)$/.test(s)).join('/');
        const r = route === '/' ? '/' : route.replace(/\/$/, '');
        if (!PAGE_INDEX.has(r)) PAGE_INDEX.set(r, []);
        PAGE_INDEX.get(r).push(rel);
      }
    }
  };
  walk('app');
  return PAGE_INDEX;
}

function resolveImport(fromFile, spec) {
  let base;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = path.posix.join(path.posix.dirname(fromFile), spec);
  else return null;
  if (!/^(app|components)\//.test(base)) return null; // lib/ is not followed: nav labels must not satisfy a heading
  for (const c of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
    if (fs.existsSync(path.join(ROOT, c)) && fs.statSync(path.join(ROOT, c)).isFile()) return c;
  }
  return null;
}

/** the page file + the app/ and components/ files it imports (depth ≤ 4) */
function closure(entry) {
  const seen = new Set();
  const queue = [[entry, 0]];
  while (queue.length) {
    const [f, d] = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    if (d >= 4) continue;
    for (const m of read(f).matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const r = resolveImport(f, m[1]);
      if (r && !seen.has(r)) queue.push([r, d + 1]);
    }
  }
  return [...seen];
}

// a comment starts only at a line start / after whitespace or "{" ("image/*" or "https://" inside a string is not one)
const stripComments = (s) => s.replace(/(^|[\s{(])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[\s;{}(),])\/\/[^\n]*/g, '$1');
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&apos;|&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
/** text nodes and string literals of a source (comments removed) */
function candidates(src) {
  const s = stripComments(src);
  const out = [];
  // JSX text, also the parts around an expression ("Welcome back, {name}!" → "Welcome back,")
  for (const m of s.matchAll(/[>}]([^<>{}]+)[<{]/g)) out.push(decode(m[1]));
  // string literals, one quote kind at a time and one line at a time: an apostrophe in JSX text or a multi-line template
  // literal cannot shift the pairing of the others
  for (const re of [/"([^"\n]*)"/g, /'([^'\n]*)'/g, /`([^`\n$]*)`/g]) for (const m of s.matchAll(re)) out.push(decode(m[1]));
  return out.filter(Boolean);
}

/** { ok, why, files } for one heading entry; `sources` overrides file reading (negative controls) */
function checkEntry({ key, re }, opts = {}) {
  const redirects = opts.redirects || REDIRECTS;
  let route = KEY_ROUTE[key] || key;
  if (!route.startsWith('/')) return { ok: false, why: `key "${key}" is not a route and has no KEY_ROUTE entry` };
  const rd = redirects[route];
  if (rd) {
    if (!read(rd.file).includes(rd.proof)) return { ok: false, why: `documented redirect ${route} → ${rd.to} not found in ${rd.file}` };
    route = rd.to;
  }
  const pages = pageIndex().get(route) || [];
  if (pages.length !== 1) return { ok: false, why: `${route}: ${pages.length} page file(s) (expected 1${pages.length ? ': ' + pages.join(', ') : ''})` };
  const files = [...closure(pages[0]), ...(SHARED_SOURCES[route] || [])];
  const texts = opts.sources ? opts.sources.flatMap(candidates) : files.flatMap((f) => candidates(read(f)));
  const hit = texts.find((t) => re.test(t));
  return hit ? { ok: true, why: `"${hit.slice(0, 60)}"`, files } : { ok: false, why: `${re} not found in ${files.length} file(s) from ${pages[0]}`, files };
}

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

console.log('SMOKE-HEADING-SYNC (offline)');
const smokeSrc = read(SMOKE);
const { headings, locators } = parseRequired(smokeSrc);

test(`S-01 the smoke's heading checks are parsed (pinned ≥ ${MIN_HEADING_ENTRIES})`, () => {
  assert(headings.length >= MIN_HEADING_ENTRIES, `${headings.length} heading entries parsed`);
  assert(headings.some((h) => h.key === '/admin/support/flags'), '/admin/support/flags entry missing');
  return `${headings.length} heading checks · ${locators.length} locator-only (not text): ${locators.join(', ')}`;
});

test('S-02 + S-03 every expected heading exists in the code that renders its page', () => {
  const bad = [];
  for (const h of headings) {
    const r = checkEntry(h);
    if (!r.ok) bad.push(`${h.key}: ${r.why}`);
  }
  assert(bad.length === 0, `${bad.length} stale / unresolved:\n        ${bad.join('\n        ')}`);
  return `${headings.length}/${headings.length} headings found in source`;
});

test('S-04 negative controls: stale heading, borrowed heading, comment-only heading and undocumented redirect all fail', () => {
  // 1. a stale heading, through the real parser: the old flags expectation must fail
  const stale = smokeSrc.replace(/'\/admin\/support\/flags': \[[^\n]*\],/, `'/admin/support/flags': ['"Community Discussion Moderation" heading', H(/Community Discussion Moderation/)],`);
  const staleEntry = parseRequired(stale).headings.find((h) => h.key === '/admin/support/flags');
  assert(staleEntry && !checkEntry(staleEntry).ok, 'the stale flags heading passed');
  // 2. a heading that belongs to another page: "Payment orders" on the access page
  assert(!checkEntry({ key: '/admin/access', re: /Payment orders/ }).ok, 'a heading from /admin/payments passed on /admin/access');
  // 3. a heading present only in a comment does not count
  assert(!checkEntry({ key: '/admin/access', re: /^Only in a comment$/ }, { sources: ['// Only in a comment\n/* Only in a comment */\nexport default function P() { return <div />; }'] }).ok, 'comment-only text passed');
  //    … while the same text as a JSX text node does (the control is not vacuous)
  assert(checkEntry({ key: '/admin/access', re: /^Only in a comment$/ }, { sources: ['export default function P() { return <h1>Only in a comment</h1>; }'] }).ok, 'a real text node failed');
  // 4. a redirect route without its documented redirect fails (no page file of its own)
  assert(!checkEntry({ key: '/premium', re: /^Plans and pricing$/ }, { redirects: {} }).ok, 'an undocumented redirect passed');
  return '4 forbidden forms fail · 1 positive control passes';
});

console.log(`SMOKE-HEADING-SYNC: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
