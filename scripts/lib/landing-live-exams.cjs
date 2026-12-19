/**
 * NIGHTLY-RED-1218 (owner 2026-12-19, option A): the live-exam rules of "/" and "/hi", stated ONCE for the two live
 * gates that check them (UX2A-LIVE L-10, LANDING1-PAGES L-11 / L-12) and proved offline with negative controls
 * (UX2A-OFFLINE L-10o). Pure: no network, no env, no page code (the sentences are restated here from the owner's copy,
 * not built with the page's own joinNames, so a drift in the page is caught, not copied).
 *
 * Why: nightly 50414627059 went red when a second exam (SSC GD Constable) went live — the gates had "today: SSC CGL"
 * written into them (FAQ 1 = "SSC CGL is live now.") and asked the single star card to name EVERY live exam of its
 * category. The rules below hold for any number of live exams:
 *   - FAQ 1 names exactly the live exams, in the page's order (PostgREST order=title, the page's own read), EN + HI
 *   - the star card is the FIRST live exam (same order) with exactly one start link to its exam page
 *   - every live exam of a category is named in FAQ 1, and the category page lists exactly its live exams as links
 *     ("/" links to that category page) — so no live exam is unreachable or unnamed on "/"
 *
 * `live` items: { slug, title } in the page's order.
 */

const FAQ1 = {
  en: { one: ' is live now.', many: ' are live now.', and: 'and', none: 'Exams are being added step by step, starting with SSC.' },
  hi: { one: ' अभी उपलब्ध है।', many: ' अभी उपलब्ध हैं।', and: 'और', none: 'परीक्षाएँ धीरे-धीरे जोड़ी जा रही हैं, शुरुआत SSC से।' },
};

/** "A" · "A and B" · "A, B and C" (HI: "और") */
function joinTitles(titles, and) {
  if (titles.length <= 1) return titles[0] || '';
  return `${titles.slice(0, -1).join(', ')} ${and} ${titles[titles.length - 1]}`;
}

/** the opening sentence FAQ 1 must start with for these live exam titles */
function faq1Expected(lang, titles) {
  const c = FAQ1[lang];
  if (!c) throw new Error(`faq1Expected: unknown language ${lang}`);
  const clean = titles.map((t) => String(t).trim()).filter(Boolean);
  if (clean.length === 0) return c.none;
  return joinTitles(clean, c.and) + (clean.length === 1 ? c.one : c.many);
}

/** FAQ 1 names exactly these live exams (one too few or one extra → false) */
function faq1NamesExactly(faq1Text, lang, titles) {
  return String(faq1Text || '').trim().startsWith(faq1Expected(lang, titles));
}

/** the star card is the first live exam, named, with exactly one start link to its exam page */
function starCardOk(card, live) {
  const first = live[0];
  return !!(card && first && card.star && card.live === 'true' && !/Coming soon/.test(card.text || '')
    && (card.text || '').includes(first.title) && Array.isArray(card.starts) && card.starts.length === 1 && card.starts[0] === `/exams/${first.slug}`);
}

/** the category page lists exactly its live exams as links (no extra, none missing; href + title) */
function categoryListsExactly(active, live) {
  return Array.isArray(active) && active.length === live.length
    && live.every((e) => active.some((a) => a.href === `/exams/${e.slug}` && a.text === e.title));
}

/** a name that is NOT live, for the "extra exam" negative control (first of a fixed list not in `titles`) */
function nonLiveTitle(titles) {
  const pool = ['SSC CHSL', 'SSC MTS', 'RRB NTPC', 'NC Control Exam (never live)'];
  return pool.find((t) => !titles.includes(t));
}

/**
 * Negative controls against the REAL rendered data: each mutated expectation must be REJECTED by the same rule.
 * Returns the names of the controls that were NOT caught (empty = all caught).
 */
function negativeControls({ faq1 = {}, live, card, categoryActive }) {
  const titles = live.map((e) => e.title);
  const extra = { slug: 'nc-control-exam', title: nonLiveTitle(titles) };
  const missed = [];
  for (const lang of Object.keys(faq1)) {
    if (faq1NamesExactly(faq1[lang], lang, titles.slice(0, -1))) missed.push(`FAQ 1 ${lang}: one live exam too few`);
    if (faq1NamesExactly(faq1[lang], lang, [...titles, extra.title])) missed.push(`FAQ 1 ${lang}: an extra non-live exam`);
  }
  if (card !== undefined && starCardOk(card, [extra, ...live])) missed.push('star card: a different exam is first');
  if (categoryActive !== undefined) {
    if (categoryListsExactly(categoryActive, live.slice(0, -1))) missed.push('category page: one live exam too few');
    if (categoryListsExactly(categoryActive, [...live, extra])) missed.push('category page: an extra non-live exam');
  }
  return missed;
}

module.exports = { FAQ1, joinTitles, faq1Expected, faq1NamesExactly, starCardOk, categoryListsExactly, nonLiveTitle, negativeControls };
