#!/usr/bin/env node
/**
 * LANDING-1 — the landing pages "/" (EN) and "/hi" (HI) against a LOCAL production build (anonymous, read-only):
 *   L-1 EN renders the H1 "Find your weak topics. Fix them. Score better in your next attempt."; HI renders
 *       "अपने कमज़ोर टॉपिक पहचानें"; one H1 each; the landing wrapper carries lang="en" / lang="hi"
 *   L-2 the language switch: two links (EN → /, हिंदी → /hi) with aria-current on the current one; following it changes
 *       the visible copy and the lang attribute
 *   L-3 all sections present (data-landing-section: header, hero, find-exam, choose-exam, pain, how, free-pro, library,
 *       promises, faq, final-cta); landmarks header / main / footer (THE public footer, FOOTER-1); "Start free" → /auth/signup
 *   L-4 hreflang alternates (en, hi, x-default → /) and a canonical on both pages
 *   L-5 responsive: 1280 / 768 / 390 / 360 px — no horizontal overflow (EN + HI); on phone the header shows the logo,
 *       the language switch and the menu button, and the nav / CTAs are inside the menu
 *   L-6 link check: every internal link on "/" and "/hi" answers 200 (redirects followed), never 404
 *   L-7 negative paths: "/?lang=zz" (an invalid value) → the English page, 200; JavaScript disabled → the content and
 *       links render (server-rendered), the FAQ <details> and the phone menu still open
 *   L-8 CLS < 0.1 on "/" and "/hi" (PerformanceObserver layout-shift, phone + desktop, load + scroll)
 *   L-8b (owner, 2026-12-02) the font-swap stress: every font file delayed 3 s AND the metric fallbacks forced to a
 *       non-Arial face (DejaVu Sans → Roboto → Verdana) at size-adjust 85 % (narrow) and 115 % (wide) — "/" and "/hi" at
 *       390 and 1280: CLS ≤ 0.05. Proven discriminating: with the old swap fonts on the hero H1, "/" read 0.41 (390,
 *       narrow) and 0.25 (1280, wide); with the optional hero twins ≤ 0.04
 *   L-9 data-driven categories: a live category is a link to /exams/<slug>; a category without live exams is NOT a link
 *       and shows "Coming soon" / "जल्द आ रहा है"; SSC (live today) is a link; chips only for live SSC exams
 *   L-10 accessibility basics: focusable controls ≥ 48 px tall at 390 / 360 px (BRAND2 P-03); reduced motion → no transition on the cards
 *   L-11 owner round 3: FAQ 1 names the LIVE exams — NIGHTLY-RED-1218 (owner 2026-12-19): the expected sentence (EN + HI)
 *        is built from the live active-exam list (the page's own anonymous read: is_active, order=title; scripts/lib/
 *        landing-live-exams.cjs), never written in; L-11n negative controls: the same rule REJECTS the real FAQ 1 against
 *        a list with one live exam too few and against one with an extra non-live exam; while fewer than 10 Hindi LESSONS are published (HINDI-CLAIM-1; Hindi questions alone never count) the
 *        badge / sub / FAQ 3 / promise 4 show the "Hindi on the way" lines; the phone menu = Sign in, then the start action,
 *        then the nav (UXFIX1 X-05 exemption); with sign-up open the start action is "Start free" → /auth/signup
 *   LANDING-2 (re-pointed, rules kept): the H1 is the two-tone v2 headline; the search band (find-exam + chips) is gone
 *       and stays gone; L-9 = the live exam is the STAR card (its CTA → /exams/<exam>), the not-live categories are
 *       "Coming soon" rows that are NOT links; L-12 = the star card names the FIRST live exam from data (order=title;
 *       NIGHTLY-RED-1218: was "today SSC CGL", written in)
 *   --shots: full-page screenshots (desktop EN, phone EN, phone HI) → docs/design/screens/landing-1/
 * Usage: node scripts/live/test_landing1_pages.cjs [http://localhost:3100] [--shots]
 */
const fs = require('fs');
const path = require('path');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const SHOTS = process.argv.includes('--shots');
const ROOT = path.resolve(__dirname, '..', '..');
const LLE = require('../lib/landing-live-exams.cjs');

/** NIGHTLY-RED-1218: the live exams as the page reads them (anonymous PostgREST: is_active, order=title); null on failure.
 *  Prints nothing about the request (no host, no key). */
async function readLiveExams() {
  const { readEnv } = require('../db/_db-env.cjs');
  const env = readEnv();
  const url = env('NEXT_PUBLIC_SUPABASE_URL');
  const anon = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !anon) return null;
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(`${url}/rest/v1/exams?select=slug,title&is_active=eq.true&order=title`, { headers: { apikey: anon, Authorization: `Bearer ${anon}` }, signal: AbortSignal.timeout(30000) });
      const rows = await r.json();
      return Array.isArray(rows) ? rows.filter((e) => typeof e.title === 'string' && e.title.trim()) : null;
    } catch { /* retry */ }
  }
  return null;
}
const SHOT_DIR = path.join(ROOT, 'docs/design/screens/landing-1');
let ok = true;
let passed = 0;
let failed = 0;
const chk = (n, cond, info) => {
  if (cond) passed++; else { failed++; ok = false; }
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${info !== undefined && info !== '' ? ' — ' + String(info).slice(0, 400) : ''}`);
};
// LIVE-GREEN-1 3b (owner, re-pointed): FOOTER-1 replaced the landing footer section with THE public footer — the footer
// is checked as the landmark (landmarks.footer below), no longer as a data-landing-section
const SECTIONS = ['header', 'hero', 'choose-exam', 'pain', 'how', 'free-pro', 'library', 'final-cta', 'promises', 'faq'];

// L8-DIAG (owner, 2026-12-02): for a FAILING L-8 view only —
//   one safe DIAG line (run-quiet R6-DIAG-1 format: page, width, cls, the top 2 shifting elements; characters outside
//   [A-Za-z0-9/_.-] become "_", ≤ 40 each), and in CI (RUNNER_TEMP) a full-page screenshot + the layout-shift entries
//   (selector, text ≤ 40, rect before → after, time, scrollY) under $RUNNER_TEMP/gate-logs/landing1-l8/, which the
//   pages shard's EXISTING failure-only gate-logs upload carries. Public anonymous pages only; no cookie, header or env.
const L8_DIR = process.env.RUNNER_TEMP ? path.join(process.env.RUNNER_TEMP, 'gate-logs', 'landing1-l8') : null;
const diagSafe = (s) => String(s || '').replace(/[^A-Za-z0-9/_.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'none';
function l8TopSources(shifts) {
  const score = new Map();
  for (const e of shifts) for (const s of e.sources) {
    const k = `${s.sel}|${s.text}`;
    score.set(k, (score.get(k) || 0) + e.value);
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => { const [sel, text] = k.split('|'); return { sel, text, value: +v.toFixed(4) }; });
}
async function l8Diag({ page, url, vw, cls, shifts }) {
  const top = l8TopSources(shifts);
  const pair = (i) => (top[i] ? `${diagSafe(top[i].sel)}/${diagSafe(top[i].text)}`.slice(0, 40) : 'none');
  console.log(`DIAG L-8 page=${diagSafe(url === '/' ? 'home' : url)} width=${vw} cls=${cls.toFixed(4)} first=${pair(0)} second=${pair(1)}`);
  if (!L8_DIR) return;
  try {
    fs.mkdirSync(L8_DIR, { recursive: true });
    const name = `${url === '/' ? 'home' : url.replace(/\W+/g, '')}-${vw}`;
    await page.screenshot({ path: path.join(L8_DIR, `${name}.png`), fullPage: true });
    fs.writeFileSync(path.join(L8_DIR, `${name}.json`), JSON.stringify({ url, width: vw, cls, top, shifts }, null, 1));
  } catch {
    console.log(`DIAG L-8 page=${diagSafe(url === '/' ? 'home' : url)} artifact=failed`);
  }
}
const H1_EN = 'Find your weak topics. Fix them. Score better next attempt.';
const H1_HI = 'अपने कमज़ोर टॉपिक पहचानें';

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));

    // L-1 / L-3 / L-4 / L-9 on both languages
    const info = {};
    for (const [lang, url] of [['en', '/'], ['hi', '/hi']]) {
      const resp = await page.goto(BASE + url, { waitUntil: 'load', timeout: 60000 });
      const d = await page.evaluate(() => {
        const lp = document.querySelector('[data-landing="v2"]');
        const a = (sel) => [...document.querySelectorAll(sel)];
        return {
          h1: a('h1').map((h) => h.textContent.replace(/\s+/g, ' ').trim()),
          lang: lp && lp.getAttribute('lang'),
          // NAV-1 Stage A: the header section is THE shared visitor header (data-visitor-header)
          sections: [...(document.querySelector('[data-landing="v2"] [data-visitor-header]') ? ['header'] : []), ...a('[data-landing-section]').map((s) => s.getAttribute('data-landing-section'))],
          landmarks: { header: !!document.querySelector('[data-landing="v2"] header'), main: !!document.querySelector('main#main-content'), footer: !!document.querySelector('[data-landing="v2"] footer') },
          start: a('a[data-landing-cta="start"]').map((x) => x.getAttribute('href')),
          switcher: a('.cl-vh__lang--bar a').map((x) => ({ href: x.getAttribute('href'), current: x.getAttribute('aria-current'), text: x.textContent.trim() })),
          canonical: (document.querySelector('link[rel="canonical"]') || {}).href || null,
          alternates: a('link[rel="alternate"][hreflang]').map((l) => [l.getAttribute('hreflang'), new URL(l.href).pathname]),
          cats: a('[data-category]').map((c) => ({ slug: c.getAttribute('data-category'), link: c.tagName === 'A' || !!c.querySelector('a:not([data-landing-start-exam]):not(.lp-tag--link)'), href: c.getAttribute('href'), live: c.getAttribute('data-live'), star: c.tagName === 'ARTICLE', startHref: (c.querySelector('a[data-landing-start-exam]') || { getAttribute: () => null }).getAttribute('href'), soon: !!c.querySelector('.lp-exam__soon'), soonText: (c.querySelector('.lp-exam__soon') || {}).textContent || '' })),
          // LANDING-2: the search band and its chips are gone
          chips: a('.lp-chips a, .lp-search').map((x) => x.getAttribute('href')),
          visible: document.body.innerText,
        };
      });
      info[lang] = d;
      const wantH1 = lang === 'en' ? d.h1[0] === H1_EN : (d.h1[0] || '').startsWith(H1_HI);
      chk(`L-1 ${url} → 200, ONE h1 = the ${lang.toUpperCase()} headline, lang="${lang}"`, resp && resp.status() === 200 && d.h1.length === 1 && wantH1 && d.lang === lang, `${resp && resp.status()} ${JSON.stringify(d.h1)} lang=${d.lang}`);
      const missing = SECTIONS.filter((s) => !d.sections.includes(s));
      chk(`L-3 ${url}: all sections present (10 page sections + header / footer) and the landmarks; "Start free" → /auth/signup`,
        missing.length === 0 && d.landmarks.header && d.landmarks.main && d.landmarks.footer && d.start.length >= 1 && d.start.every((h) => h === '/auth/signup'), `missing: ${missing.join(',')} ${JSON.stringify(d.landmarks)} ${d.start}`);
      const alt = Object.fromEntries(d.alternates);
      chk(`L-4 ${url}: canonical ${url} + hreflang en → /, hi → /hi, x-default → /`,
        d.canonical && new URL(d.canonical).pathname === url && alt.en === '/' && alt.hi === '/hi' && alt['x-default'] === '/', `${d.canonical} ${JSON.stringify(d.alternates)}`);
      const sw = d.switcher;
      chk(`L-2 ${url}: the switch is two links (EN → /, हिंदी → /hi), aria-current on ${lang.toUpperCase()} only`,
        sw.length === 2 && sw[0].href === '/' && sw[1].href === '/hi' && (lang === 'en' ? sw[0].current === 'page' && !sw[1].current : sw[1].current === 'page' && !sw[0].current), JSON.stringify(sw));
      const bad = d.cats.filter((c) => c.slug !== 'all' && (c.live === 'true' ? !(c.star && /^\/exams\/[a-z0-9-]+$/.test(c.startHref || '') && !c.soon) : (c.link || !c.soon)));
      const soonWord = lang === 'en' ? 'Coming soon' : 'जल्द आ रहा है';
      chk(`L-9 ${url}: the live exam is the star card (→ /exams/<exam>); the other categories are not links and say "${soonWord}"; SSC (live) is the star; no search band / chips`,
        d.cats.length >= 3 && bad.length === 0 && d.cats.filter((c) => c.soon).length >= 1 && d.cats.filter((c) => c.soon).every((c) => c.soonText === soonWord) && d.chips.length === 0 && (d.cats.find((c) => c.slug === 'ssc') || {}).live === 'true' && (d.cats.find((c) => c.slug === 'ssc') || {}).star === true,
        `${d.cats.map((c) => `${c.slug}:${c.live}`).join(' ')} bad=${JSON.stringify(bad)} chips=${d.chips}`);
    }
    // L-11 owner round 3: data-driven copy as served today
    {
      const en = info.en.visible;
      const hi = info.hi.visible;
      const lines = {};
      for (const [lang, url] of [['en', '/'], ['hi', '/hi']]) {
        await page.goto(BASE + url, { waitUntil: 'load' });
        lines[lang] = await page.evaluate(() => ({
          faq1: document.querySelector('.lp-faq details p').textContent.trim(),
          faq3: document.querySelectorAll('.lp-faq summary')[2].textContent.trim(),
          badge: document.querySelector('.lp-badge').textContent.trim(),
          sub: document.querySelector('.lp-sub').textContent.trim(),
          promise4: document.querySelectorAll('.lp-pr b')[3].textContent.trim(),
          ssc: (document.querySelector('[data-landing-star] h3') || {}).textContent || '',
          soonSubtitles: [...document.querySelectorAll('[data-live="false"] small')].map((x) => x.textContent.trim()),
        }));
      }
      // LANDING-1.1: the footer line follows the published-Hindi condition; a live card names its live exams; /hi in the sitemap
      // L-12 footer "made" line — RETIRED (LIVE-GREEN-1 3b, owner): FOOTER-1 replaced the landing footer; its successor is
      // THE public footer's rule "no Hindi claim at all" (scripts/test_landing1.cjs LD-9 (a), FOOTER-1 gates)
      // NIGHTLY-RED-1218 (owner 2026-12-19): the live exams from data, as the page reads them (was "SSC CGL", written in)
      const liveExams = await readLiveExams();
      const titles = (liveExams || []).map((e) => e.title.trim());
      const first = titles[0] || null;
      chk('L-12 the star card names the FIRST live exam from data (order=title, EN + HI); Coming-soon rows keep their examples',
        !!first && lines.en.ssc.trim() === first && lines.hi.ssc.trim() === first && lines.en.soonSubtitles.length >= 1 && lines.en.soonSubtitles.every((x) => x.length > 0), JSON.stringify({ star: [lines.en.ssc, lines.hi.ssc], firstLive: first, liveRead: liveExams ? titles.length : 'failed' }));
      const sm = await (await fetch(BASE + '/sitemap.xml', { signal: AbortSignal.timeout(60000) })).text();
      const smHome = (sm.match(/<url>\s*<loc>[^<]*?<\/loc>[\s\S]*?<\/url>/g) || []).find((u) => /<loc>https?:\/\/[^<\/]+\/?<\/loc>/.test(u)) || '';
      const smHi = (sm.match(/<url>[\s\S]*?<\/url>/g) || []).find((u) => /<loc>https?:\/\/[^<]+\/hi<\/loc>/.test(u)) || '';
      const pick = (u, tag) => (u.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1];
      chk('L-12 /sitemap.xml lists /hi with the same priority / changefreq as "/" and hreflang alternates en + hi on both',
        smHi && pick(smHi, 'priority') === pick(smHome, 'priority') && pick(smHi, 'changefreq') === pick(smHome, 'changefreq') && /hreflang="hi"/.test(smHi) && /hreflang="en"/.test(smHi) && /hreflang="hi"/.test(smHome),
        `${pick(smHome, 'priority')}/${pick(smHome, 'changefreq')} vs ${pick(smHi, 'priority')}/${pick(smHi, 'changefreq')}`);
      // NIGHTLY-RED-1218: FAQ 1 = exactly the live exams in the page's order (EN + HI), built from the live list; no claim of
      // CHSL / MTS while they are not live. L-11n: the same rule must REJECT the real FAQ 1 against a list with one live exam
      // too few and against one with an extra non-live exam (the controls fail closed when the live read failed)
      const faq1 = { en: lines.en.faq1.replace(/\s+/g, ' ').trim(), hi: lines.hi.faq1.replace(/\s+/g, ' ').trim() };
      const notLiveWords = ['CHSL', 'MTS'].filter((w) => !titles.some((t) => t.includes(w)));
      chk('L-11 FAQ 1 names exactly the live exams, built from the live list (EN + HI, order=title); no CHSL / MTS claim while not live',
        titles.length >= 1 && LLE.faq1NamesExactly(faq1.en, 'en', titles) && LLE.faq1NamesExactly(faq1.hi, 'hi', titles) && notLiveWords.every((w) => !(faq1.en + faq1.hi).includes(w)),
        JSON.stringify({ live: liveExams ? titles : 'read failed', want: titles.length ? [LLE.faq1Expected('en', titles), LLE.faq1Expected('hi', titles)] : null, got: [faq1.en.slice(0, 120), faq1.hi.slice(0, 120)] }));
      const extra = LLE.nonLiveTitle(titles);
      chk('L-11n negative control: FAQ 1 checked against a list with one live exam too few is REJECTED (EN + HI)',
        titles.length >= 1 && !LLE.faq1NamesExactly(faq1.en, 'en', titles.slice(0, -1)) && !LLE.faq1NamesExactly(faq1.hi, 'hi', titles.slice(0, -1)), `without ${JSON.stringify(titles[titles.length - 1] || null)}`);
      chk('L-11n negative control: FAQ 1 checked against a list with an extra non-live exam is REJECTED (EN + HI)',
        titles.length >= 1 && !LLE.faq1NamesExactly(faq1.en, 'en', [...titles, extra]) && !LLE.faq1NamesExactly(faq1.hi, 'hi', [...titles, extra]), `with ${JSON.stringify(extra)}`);
      const claim = /Hindi (&|and) English|in Hindi and English|Learn in the language you think in|Can I study in Hindi|हिंदी और English में/;
      const noHindiClaim = ['en', 'hi'].every((l) => !claim.test(JSON.stringify(lines[l]))) && lines.en.promise4 === 'Hindi on the way' && lines.en.faq3 === 'Is it available in Hindi?' && lines.hi.promise4 === 'हिंदी जल्द आ रही है';
      chk('L-11 fewer than 10 published Hindi lessons today (HINDI-CLAIM-1; 1 Hindi question is published) → the "Hindi on the way" lines (badge, sub, FAQ 3, promise 4; EN + HI), no Hindi claim', noHindiClaim, JSON.stringify(lines));
      chk('L-11 sign-up open → every start action is "Start free" / "मुफ़्त शुरू करें" → /auth/signup', /Start free/.test(en) && /मुफ़्त शुरू करें/.test(hi), '');
    }
    // L-2 following the switch changes the copy and the lang
    await page.goto(BASE + '/', { waitUntil: 'load' });
    // LANDING-2 (re-pointed, rule kept): the switch is the globe menu — open it, then follow "हिंदी"
    await page.click('.cl-vh__lang--bar summary');
    await page.click('.cl-vh__lang--bar a[hreflang="hi"]'); // NAV-1: the shared header switch
    await page.waitForURL(/\/hi$/);
    const after = await page.evaluate(() => ({ h1: document.querySelector('h1').textContent, lang: document.querySelector('[data-landing="v2"]').getAttribute('lang') }));
    chk('L-2 following "हिंदी" on / → /hi: the visible H1 and the lang attribute change', after.h1.startsWith(H1_HI) && after.lang === 'hi', JSON.stringify(after));
    chk('L-1 no page error on load', errors.length === 0, errors.join(' | '));

    // L-5 responsive
    for (const w of [1280, 768, 390, 360]) {
      for (const url of ['/', '/hi']) {
        const p = await ctx.newPage();
        await p.setViewportSize({ width: w, height: 900 });
        await p.goto(BASE + url, { waitUntil: 'load' });
        const r = await p.evaluate(() => {
          const vis = (el) => !!el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
          return {
            sw: document.documentElement.scrollWidth,
            cw: document.documentElement.clientWidth,
            // NAV-1 Stage A: the shared visitor header (spec §1 M1: phone bar = logo + compact start + menu)
            logo: vis(document.querySelector('.cl-vh .cl-vh__logo-img')),
            lang: vis(document.querySelector('.cl-vh .cl-vh__lang--bar')),
            burger: vis(document.querySelector('.cl-vh__burger')),
            start: vis(document.querySelector('.cl-vh .auth-out.cl-vh__compact [data-start="compact"]')),
            nav: vis(document.querySelector('.cl-vh .cl-vh__nav')),
            cta: vis(document.querySelector('.cl-vh .cl-vh__auth.auth-out')),
          };
        });
        const phone = w <= 600;
        chk(`L-5 ${w} px ${url}: no horizontal overflow${phone ? '; header = logo + start action + menu button (nav, language switch and Sign in in the menu)' : ''}`,
          r.sw <= r.cw && (!phone || (r.logo && r.start && r.burger && !r.lang && !r.nav && !r.cta)), JSON.stringify(r));
        if (phone && url === '/') {
          await p.click('.cl-vh__burger');
          await p.waitForTimeout(250);
          const menu = await p.evaluate(() => [...document.querySelectorAll('[data-drawer-panel] a, [data-drawer-panel] summary')].filter((a) => a.getBoundingClientRect().height > 0).map((a) => a.getAttribute('href') || 'exams-list'));
          const si = menu.indexOf('/auth/login');
          chk(`L-5 ${w} px: the menu opens with Exams, Current Affairs, Mock Tests, the language switch, then Sign in BEFORE the start action (NAV-1 spec §1; X-05 exemption)`, menu[0] === 'exams-list' && ['/current-affairs', '/mock-tests', '/', '/hi'].every((h) => menu.includes(h)) && si > 0 && ['/auth/signup', '/exams'].includes(menu[si + 1]), menu.join(' '));
          // L-10 tap targets ≥ 48 px (visible links / summaries); NAV-1: a header pill's target includes its ::after hit area
          const small = await p.evaluate(() => [...document.querySelectorAll('[data-landing="v2"] a, [data-landing="v2"] summary, [data-landing="v2"] button')]
            .filter((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(a).visibility !== 'hidden'; })
            .map((a) => { const after = getComputedStyle(a, '::after'); const extra = after.content !== 'none' && after.position === 'absolute' ? Math.max(0, -2 * parseFloat(after.top || '0')) : 0; return [a, a.getBoundingClientRect().height + extra]; })
            .filter(([, h]) => h < 48)
            .map(([a, h]) => `${(a.textContent || a.getAttribute('aria-label') || '').trim().slice(0, 24)}:${Math.round(h)}`));
          chk(`L-10 ${w} px: every visible link / summary is ≥ 48 px tall`, small.length === 0, small.join(', '));
        }
        await p.close();
      }
    }

    // L-6 link check (every internal href on both pages)
    const hrefs = new Set([...info.en.visible ? [] : []]);
    for (const url of ['/', '/hi']) {
      await page.goto(BASE + url, { waitUntil: 'load' });
      for (const h of await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')))) {
        if (h.startsWith('/') && !h.startsWith('//')) hrefs.add(h.split('#')[0] || '/');
      }
    }
    const bad = [];
    for (const h of hrefs) {
      const r = await fetch(BASE + h, { redirect: 'follow', signal: AbortSignal.timeout(60000) }).catch(() => null);
      if (!r || r.status !== 200) bad.push(`${h}:${r ? r.status : 'ERR'}`);
    }
    chk(`L-6 every internal link answers 200 (${hrefs.size} distinct)`, bad.length === 0, bad.join(' '));

    // L-7 negative paths
    const inv = await fetch(BASE + '/?lang=zz', { signal: AbortSignal.timeout(60000) });
    const invHtml = await inv.text();
    chk('L-7 /?lang=zz (an invalid value) → 200, the English page', inv.status === 200 && invHtml.includes('lang="en" data-landing="v2"') && invHtml.includes('Find your weak topics.'), String(inv.status));
    const nojs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const nj = await nojs.newPage();
    await nj.goto(BASE + '/hi', { waitUntil: 'load' });
    const before = await nj.evaluate(() => ({ h1: document.querySelector('h1') && document.querySelector('h1').textContent, links: document.querySelectorAll('a[href]').length, open: [...document.querySelectorAll('.lp-faq details')].map((d) => d.open) }));
    await nj.click('.lp-faq details:nth-child(2) summary');
    await nj.click('.cl-vh__burger');
    const afterNj = await nj.evaluate(() => ({ second: document.querySelectorAll('.lp-faq details')[1].open, menu: document.querySelector('.cl-vh__drawer').open }));
    chk('L-7 JavaScript disabled: the content and links render; a FAQ item and the phone menu still open (native <details>)',
      before.h1 && before.h1.startsWith(H1_HI) && before.links > 20 && before.open[0] === true && afterNj.second === true && afterNj.menu === true, JSON.stringify({ before: { ...before, h1: !!before.h1 }, afterNj }));
    await nojs.close();

    // L-8 CLS
    for (const [vw, vh] of [[390, 844], [1280, 900]]) {
      for (const url of ['/', '/hi']) {
        const c = await browser.newContext({ viewport: { width: vw, height: vh } });
        const p = await c.newPage();
        // L8-DIAG (owner, 2026-12-02): every shift is recorded with its sources (selector, text snippet ≤ 40, rect before →
        // after, time) — used ONLY when the view fails: one DIAG line + a screenshot / JSON in the failure-only gate-logs
        await p.addInitScript(() => {
          window.__cls = 0;
          window.__shifts = [];
          const sel = (n) => {
            if (!n) return 'null';
            if (n.nodeType !== 1) return n.nodeName.toLowerCase();
            const cls = typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
            return `${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${cls}`;
          };
          const snip = (n) => (n && n.textContent ? n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '');
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) {
              if (e.hadRecentInput) continue;
              window.__cls += e.value;
              window.__shifts.push({ value: e.value, t: Math.round(e.startTime), scrollY: Math.round(window.scrollY), sources: (e.sources || []).map((x) => ({ sel: sel(x.node), text: snip(x.node), before: [x.previousRect.x, x.previousRect.y, x.previousRect.width, x.previousRect.height].map(Math.round), after: [x.currentRect.x, x.currentRect.y, x.currentRect.width, x.currentRect.height].map(Math.round) })) });
            }
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await p.goto(BASE + url, { waitUntil: 'load' });
        await p.waitForTimeout(1200);
        await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
        await p.waitForTimeout(500);
        const { cls, shifts } = await p.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }));
        chk(`L-8 CLS ${url} @ ${vw} px = ${cls.toFixed(4)} (< 0.1)`, cls < 0.1, cls.toFixed(4));
        if (cls >= 0.1) await l8Diag({ page: p, url, vw, cls, shifts });
        await c.close();
      }
    }

    // L-8b font-swap stress (owner, 2026-12-02): fonts delayed 3 s + the metric fallbacks forced to a non-Arial face
    const fallbackCss = (adj) => ['CL Inter Fallback', 'CL Poppins Fallback'].map((f) => `@font-face{font-family:'${f}';src:local('DejaVu Sans'),local('Roboto'),local('Verdana');size-adjust:${adj}%}`).join('');
    for (const adj of [85, 115]) {
      for (const [vw, vh] of [[390, 844], [1280, 900]]) {
        for (const url of ['/', '/hi']) {
          const c = await browser.newContext({ viewport: { width: vw, height: vh } });
          const p = await c.newPage();
          await p.route(/\.woff2(\?.*)?$/, async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue(); });
          await p.addInitScript((css) => {
            const add = () => { const s = document.createElement('style'); s.textContent = css; (document.head || document.documentElement).appendChild(s); };
            if (document.documentElement) add(); else document.addEventListener('DOMContentLoaded', add);
            window.__cls = 0;
            window.__shifts = [];
            const sel = (n) => (!n ? 'null' : n.nodeType !== 1 ? n.nodeName.toLowerCase() : `${n.tagName.toLowerCase()}${typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`);
            const snip = (n) => (n && n.textContent ? n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '');
            new PerformanceObserver((l) => {
              for (const e of l.getEntries()) {
                if (e.hadRecentInput) continue;
                window.__cls += e.value;
                window.__shifts.push({ value: e.value, t: Math.round(e.startTime), scrollY: Math.round(window.scrollY), sources: (e.sources || []).map((x) => ({ sel: sel(x.node), text: snip(x.node), before: [x.previousRect.x, x.previousRect.y, x.previousRect.width, x.previousRect.height].map(Math.round), after: [x.currentRect.x, x.currentRect.y, x.currentRect.width, x.currentRect.height].map(Math.round) })) });
              }
            }).observe({ type: 'layout-shift', buffered: true });
          }, fallbackCss(adj));
          await p.goto(BASE + url, { waitUntil: 'load', timeout: 60000 });
          await p.waitForTimeout(4000);
          await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
          await p.waitForTimeout(500);
          const { cls, shifts } = await p.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }));
          chk(`L-8b font-swap stress (fonts +3 s, fallback ${adj} %) CLS ${url} @ ${vw} px = ${cls.toFixed(4)} (≤ 0.05)`, cls <= 0.05, cls.toFixed(4));
          if (cls > 0.05) await l8Diag({ page: p, url, vw, cls, shifts });
          await c.close();
        }
      }
    }

    // L-10 reduced motion
    const rm = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
    const rp = await rm.newPage();
    await rp.goto(BASE + '/', { waitUntil: 'load' });
    const tr = await rp.evaluate(() => [...document.querySelectorAll('.lp-op, .lp-tag--link, .lp-pill, .lp-faq details')].map((e) => getComputedStyle(e).transitionDuration).filter((d) => d.split(',').some((x) => parseFloat(x) > 0)));
    chk('L-10 prefers-reduced-motion: no transition on cards, buttons, FAQ', tr.length === 0, tr.join(' '));
    await rm.close();

    if (SHOTS) {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      // JPEG (≈ 250–350 KB each): full-page PNGs were ≈ 0.8–1.2 MB each
      for (const [name, url, vw, vh] of [['desktop-en.jpg', '/', 1280, 900], ['phone-en.jpg', '/', 390, 844], ['phone-hi.jpg', '/hi', 390, 844]]) {
        const c = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
        const p = await c.newPage();
        await p.goto(BASE + url, { waitUntil: 'load' });
        await p.waitForTimeout(800);
        await p.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true, type: 'jpeg', quality: 78 });
        await c.close();
        console.log(`SHOT docs/design/screens/landing-1/${name}`);
      }
    }
    await ctx.close();
  } catch (e) {
    chk('L-x the page check ran to the end', false, e && e.message ? e.message : e);
  } finally {
    await browser.close().catch(() => {});
  }
  console.log(`LANDING-1 pages: ${passed}/${passed + failed} passed — ${ok ? 'ALL PASS' : 'FAILURES'}`);
  process.exit(ok ? 0 : 1);
})();
