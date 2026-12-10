/**
 * LANDING-1 / LANDING-2 (docs/design/LANDING_V2_SPEC.md §2): ONE shape for both languages — en.ts and hi.ts must fill every key (TypeScript checks it), so the two
 * pages can never drift apart. Copy = docs/design/LANDING_V1_SPEC.md §5, with the owner's amendments of 2026-11-21
 * (L3 honest coverage, the feature-claim replacements). Facts (dates, city, exam lists, library facts) are NOT here:
 * they live in facts.ts.
 */
export type LandingLang = "en" | "hi";

export interface LandingCopy {
  lang: LandingLang;
  meta: { title: string; description: string };
  skip: string;
  nav: { exams: string; currentAffairs: string; mockTests: string; label: string };
  langSwitch: { label: string; en: string; hi: string };
  signIn: string;
  startFree: string;
  dashboard: string;
  menu: { open: string };
  /** LANDING-2 §2.1: two-tone H1 = strong (bold) + mid (light) + grey (second tone); the eyebrow is `badge` + the LIVE
   *  exam ("SSC CGL live", data-driven) — never a hard-coded exam name */
  hero: {
    badge: string;
    h1Strong: string;
    h1Mid: string;
    h1Grey: string;
    sub: string;
    explore: string;
    tryCta: string;
    /** §2.2 the decorative phone (aria-hidden, labelled "Example"): sample values, never platform numbers */
    example: {
      label: string;
      title: string;
      sub: string;
      score: string;
      outOf: string;
      delta: string;
      weakTitle: string;
      weak: Array<{ name: string; detail: string; pct: number }>;
      q: string;
      wrongOpt: string;
      rightOpt: string;
      yourAnswer: string;
      correct: string;
      learn: string;
      roleKicker: string;
      roleTitle: string;
      floatTitle: string;
      floatText: string;
    };
  };
  /** §2.3 live counts only (each hidden when unknown; the strip needs ≥ 2 items) */
  numbers: { label: string; questions: string; fullMocks: string; free: string; freeLabel: string };
  /** §2.4 one real curated question, no sign-up */
  tryQ: {
    tag: string;
    h2: string;
    h2b: string;
    text: string;
    exam: string;
    subjects: Record<string, string>;
    optionsLabel: string;
    correct: string;
    yourAnswer: string;
    right: string;
    wrong: string;
    explanation: string;
    learn: string;
    next: string;
  };
  /** FAQ 1 answer, built from the LIVE exams at render ({LIVE_EXAMS} = their names joined naturally) — never hard-coded names */
  liveExams: { one: string; many: string; none: string; and: string };
  /** owner round 3: the Hindi-claim lines while NO Hindi content is published (the hero / FAQ 3 / promise 4 lines in
   *  this file are the Hindi-live versions) */
  hindiPending: { badge: string; sub: string; faq: { q: string; a: string }; promise: { title: string; text: string } };
  /** OG-IMAGE-1 (owner, 2026-12-10): the hero sub while the PUBLIC mock count is 0 (or unknown) — no mock-test wording.
   *  `sub` = with published Hindi content (as hero.sub), `hindiPendingSub` = without it (as hindiPending.sub) */
  noMocks: { sub: string; hindiPendingSub: string };
  /** LIVE-GREEN-1 3b (owner): while NO current-affairs article is published, the Free list drops `planItem` and the FAQ
   *  item with question `faq.q` uses this answer (no current-affairs claim on "/") */
  currentAffairsPending: { planItem: string; faq: { q: string; a: string } };
  /** LANDING-MOCKS-CLAIM (owner E4, 2026-12-10): while NO public mock is published (fn_public_mock_counts = 0 for the live
   *  exams), the Free list drops `planItem` (no "Free mock tests…" claim on "/") */
  mocksPending: { planItem: string };
  /** LANDING-1.1: a LIVE category's subtitle is built from its live exams ("CGL live · more coming"), never a fixed list */
  /** LANDING-2 §2.5: the star card (first live exam) + "Coming next" (categories without a live exam) */
  exams: {
    h2: string;
    h2b: string;
    lead: string;
    allName: string;
    allText: string;
    comingSoon: string;
    liveSuffix: string;
    moreComing: string;
    live: string;
    lessons: string;
    fullMocks: string;
    /** "Start {EXAM} free" */
    start: string;
    comingNext: string;
    tagsLabel: string;
    tags: { syllabus: string; pattern: string; cutoffs: string };
  };
  pain: { h2: string; h2b: string; lead: string; items: Array<{ quote: string; answer: string; snippet: { title: string; text: string } }> };
  /** LANDING-LOOP-1: the six-step loop; `again` is the pill on step 6 ("Back to step 1") */
  how: { h2: string; h2b: string; lead: string; again: string; steps: Array<{ title: string; text: string }> };
  plans: {
    h2: string;
    h2b: string;
    lead: string;
    free: { title: string; titleB: string; tag: string; sub: string; list: string[] };
    pro: { title: string; tag: string; soonTag: string; sub: string; list: string[]; note: string };
  };
  /** §2.9 photos only from the real site_gallery (alt text required); none → text-only */
  library: { eyebrow: string; h2: string; h2b: string; text: string; photosLabel: string };
  promises: { h2: string; lead: string; items: Array<{ title: string; text: string }> };
  faq: { h2: string; items: Array<{ q: string; a: string }> };
  final: { h2: string; h2b: string; text: string };

}
