import Link from "next/link";
import type { LandingCopy } from "@/content/landing-page/types";
import { LANDING_CATEGORIES, LANDING_FACTS, LANDING_LIBRARY_FACTS, LANDING_ROUTES as R } from "@/content/landing-page/facts";
import { LandingIcon, Tick, type LandingIconKey } from "./icons";
import { TryQuestion, type TryQuestionItem } from "./try-question";
import { Archive, BookOpen, CalendarCheck, ChartColumn, ClipboardCheck, SquarePen, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import type { LandingNumbers } from "@/lib/landing/landing-page-data";
import type { GalleryPhoto } from "@/lib/media/photo-rules";
import type { StartAction } from "@/lib/landing/landing-copy";
import { VisitorHeader } from "@/components/nav/visitor-header";
import { navLabels } from "@/content/nav/labels";
import { navCategories } from "@/lib/nav/visitor-nav";
import { PublicFooter } from "@/components/footer/public-footer";
import { footerCopy } from "@/content/footer";

/**
 * LANDING-1 — the public landing page ("/" English, "/hi" Hindi). One server component:
 *   - NAV-1: the header is THE shared visitor header (components/nav/visitor-header.tsx) with the language switch
 *     (EN → /, हिंदी → /hi, plain links with aria-current) and the owner exemptions R4 / X-05 recorded there
 *   - the FAQ is native <details> (works without JavaScript)
 *   - signed-in visitors see "Go to dashboard" through the existing pre-paint <html data-auth> hint
 *     (lib/ui/auth-hint.ts + the .auth-in / .auth-out rule in app/globals.css) — no session read on the server
 *   - the copy is RESOLVED before it gets here (lib/landing/landing-copy.ts): FAQ 1 names the live exams, the Hindi
 *     lines follow published Hindi content, and `start` is "Start free" → sign-up or, while sign-up is closed,
 *     "Explore exams" → /exams (UXFIX1 X-01)
 *   - the owner exemptions BRAND-3 R4 (solid "Start free" in the header) and UXFIX1 X-05 (phone "Sign in" in the
 *     menu) are recorded on the shared visitor header (NAV-1)
 *   - exams are data-driven (owner L3): the star card is the first LIVE exam; a category without a live exam is a muted
 *     "Coming soon" row that is not a link
 * LANDING-2 (docs/design/LANDING_V2_SPEC.md §2): hero with a two-tone H1, the data-driven eyebrow and the decorative
 * example phone; the live numbers strip; "Try a question" (the one client island); the SSC CGL star card + "Coming
 * next"; pain cards with static snippets; ONE compact "How it works" row; compact Free / Pro; the library (real
 * site_gallery photos only, else text-only); the final CTA band; promises + FAQ. Removed: the "Find your exam" search
 * band, the circle loop diagram and the duplicate tagline under the hero.
 * Honesty (§0): every number shown comes from a live read (LandingV2Data) or the item is hidden; the example phone and
 * the snippets are aria-hidden illustrations labelled "Example".
 * Copy: content/landing-page/{en,hi}.ts · facts: content/landing-page/facts.ts · styles: app/(landing)/landing.css.
 */

export type CategoryState = Record<string, boolean>; // category slug → has ≥ 1 live exam
/** LANDING-1.1: per category, the live exams' short names and whether more exams are coming */
export interface CategoryLive {
  shortNames: Record<string, string[]>;
  moreComing: Record<string, boolean>;
}

/** LANDING-2 §2: everything on "/" that comes from data (each part may be missing → that item is hidden) */
export interface LandingV2Data {
  /** the star card's exam (the first live exam) with its live counts and published guide pages; null → no star card */
  exam: LandingNumbers | null;
  /** the exact servable practice-question count (public-stats.server); null → hidden */
  questionCount: number | null;
  /** owner-curated public sample questions that passed every rule; [] → no "Try a question" */
  samples: TryQuestionItem[];
  /** real library photos (site_gallery, alt text required); [] → text-only library */
  gallery: GalleryPhoto[];
  paymentsOn: boolean;
}

/** UI-0b ICONS (decision 202): the six loop steps' Lucide icons (learn, practice, mocks, results, Mistake Vault, today's mock) */
const STEP_ICONS: LucideIcon[] = [BookOpen, SquarePen, ClipboardCheck, ChartColumn, Archive, CalendarCheck];
const PROMISE_ICONS: Array<{ k: LandingIconKey; tone: string }> = [
  { k: "shield", tone: "violet" },
  { k: "check", tone: "ocean" },
  { k: "refund", tone: "teal" },
  { k: "lang", tone: "blue" },
];

const fmt = (n: number) => n.toLocaleString("en-IN");

/**
 * NAV-1 Stage A: the landing uses THE shared visitor header (components/nav/visitor-header.tsx) — the language switch
 * on, the logo → this language's landing, the Exams menu from the same cached live data as the exam section.
 */
function Header({ t, start, live, detail }: { t: LandingCopy; start: StartAction; live: CategoryState; detail: CategoryLive }) {
  const nt = navLabels(t.lang);
  return (
    <VisitorHeader
      t={nt}
      homeHref={t.lang === "hi" ? "/hi" : "/"}
      langSwitch
      categories={navCategories(nt, { categories: live, liveShortNames: detail.shortNames, moreComing: detail.moreComing })}
      start={{ href: start.href, label: start.label }}
      auth="hint"
    />
  );
}

/**
 * LIVE-GREEN-1 3b (owner, UX2A L-14 kept): every start action in the page body is "Go to dashboard" for a signed-in
 * visitor. Both links are in the cached HTML; the pre-paint <html data-auth> hint (lib/ui/auth-hint.ts, .auth-in /
 * .auth-out in app/globals.css) shows exactly one before the first paint — same box, no layout shift, no session read.
 */
function StartOrDashboard({ t, start, where, className, arrow = false }: { t: LandingCopy; start: StartAction; where: "hero" | "plans" | "final"; className: string; arrow?: boolean }) {
  const tail = arrow ? (
    <>
      {" "}
      <span aria-hidden="true">→</span>
    </>
  ) : null;
  return (
    <>
      <Link className={`${className} auth-out`} href={start.href} data-landing-cta={where === "hero" ? "start" : undefined} data-landing-start={where}>
        {start.label}
        {tail}
      </Link>
      <Link className={`${className} auth-in`} href={R.dashboard} data-landing-dashboard={where}>
        {navLabels(t.lang).goToDashboard}
        {tail}
      </Link>
    </>
  );
}

function Hero({ t, start, eyebrow, data }: { t: LandingCopy; start: StartAction; eyebrow: string; data: LandingV2Data }) {
  return (
    <section className="lp-hero" aria-labelledby="lp-h1" data-landing-section="hero">
      <div className="lp-in lp-hero__grid">
        <div className="lp-hero__copy">
          <span className="lp-badge" data-landing-eyebrow="">
            <i aria-hidden="true" />
            {eyebrow}
          </span>
          <h1 id="lp-h1" className="lp-h1">
            <b className="lp-h1__strong">{t.hero.h1Strong}</b>
            {t.hero.h1Mid}
            <span className="lp-h1__grey">{t.hero.h1Grey}</span>
          </h1>
          <p className="lp-sub">{t.hero.sub}</p>
          <div className="lp-ctas">
            <StartOrDashboard t={t} start={start} where="hero" className="lp-pill lp-pill--pri" />
            {data.samples.length > 0 ? (
              <a className="lp-pill lp-pill--o" href="#lp-try" data-landing-try="">
                {t.hero.tryCta}
              </a>
            ) : (
              start.href !== R.exams && (
                <Link className="lp-pill lp-pill--o" href={R.exams}>
                  {t.hero.explore}
                </Link>
              )
            )}
          </div>
          <Numbers t={t} data={data} />
        </div>
        <HeroVisual t={t} />
      </div>
    </section>
  );
}

/** §2.3 live counts only; an unknown count is left out; fewer than 2 items → no strip */
function Numbers({ t, data }: { t: LandingCopy; data: LandingV2Data }) {
  const items: Array<{ k: string; value: string; label: string }> = [];
  if (typeof data.questionCount === "number" && data.questionCount > 0) items.push({ k: "questions", value: fmt(data.questionCount), label: t.numbers.questions });
  if (typeof data.exam?.fullMocks === "number" && data.exam.fullMocks > 0) items.push({ k: "full-mocks", value: fmt(data.exam.fullMocks), label: t.numbers.fullMocks });
  items.push({ k: "free", value: t.numbers.free, label: t.numbers.freeLabel });
  if (items.length < 2) return null;
  return (
    <ul className="lp-nums" aria-label={t.numbers.label} data-landing-numbers="">
      {items.map((i) => (
        <li key={i.k} data-number={i.k}>
          {/* "₹" in the system font: the Poppins / Noto Devanagari faces include U+20B9, so a Poppins "₹" would download a
              Devanagari font file on the English page (BRAND2 P-01) */}
          <b>{i.value.startsWith("₹") ? <><span className="lp-rupee">₹</span>{i.value.slice(1)}</> : i.value}</b>
          <small>{i.label}</small>
        </li>
      ))}
    </ul>
  );
}

/** §2.2 the decorative example result (HTML/CSS, aria-hidden, labelled "Example"); fixed size → no layout shift */
function HeroVisual({ t }: { t: LandingCopy }) {
  const x = t.hero.example;
  return (
    <div className="lp-stage" aria-hidden="true" data-landing-example="">
      <div className="lp-role">
        <span className="lp-role__mark" />
        <span className="lp-role__tag">
          <small>{x.roleKicker}</small>
          <b>{x.roleTitle}</b>
        </span>
      </div>
      <div className="lp-phone">
        <span className="lp-phone__ex">{x.label}</span>
        <div className="lp-phone__top">
          <span>{x.title}</span>
          <span className="lp-mu">{x.sub}</span>
        </div>
        <div className="lp-phone__card">
          <div className="lp-phone__big">
            {x.score} <small>{x.outOf}</small>
          </div>
          <span className="lp-chipg">{x.delta}</span>
        </div>
        <div className="lp-phone__card">
          <b className="lp-phone__h">{x.weakTitle}</b>
          {x.weak.map((w) => (
            <div key={w.name} className="lp-wtr">
              <span>
                {w.name}
                <br />
                <span className="lp-mini">{w.detail}</span>
              </span>
              <span className="lp-bar">
                <i style={{ width: `${w.pct}%` }} />
              </span>
            </div>
          ))}
        </div>
        <div className="lp-phone__card">
          <b className="lp-phone__h">{x.q}</b>
          <div className="lp-popt lp-popt--y">
            <span>{x.wrongOpt}</span>
            <em>{x.yourAnswer}</em>
          </div>
          <div className="lp-popt lp-popt--c">
            <span>{x.rightOpt}</span>
            <em>{x.correct}</em>
          </div>
        </div>
        <div className="lp-phone__card lp-phone__learn">{x.learn}</div>
      </div>
      <div className="lp-float">
        <span className="lp-float__ic">
          <Icon icon={Archive} size={20} />
        </span>
        <span>
          <b>{x.floatTitle}</b>
          <span className="lp-mu">{x.floatText}</span>
        </span>
      </div>
    </div>
  );
}

/** §2.4 one real curated question (hidden when none passed the server checks) */
function Try({ t, samples }: { t: LandingCopy; samples: TryQuestionItem[] }) {
  if (samples.length === 0) return null;
  return (
    <section className="lp-sec lp-sec--tight" id="lp-try" aria-labelledby="lp-try-h" data-landing-section="try-question">
      <div className="lp-in">
        <div className="lp-try">
          <div>
            <span className="lp-tag">{t.tryQ.tag}</span>
            <h2 id="lp-try-h" className="lp-h2">
              {t.tryQ.h2} <span>{t.tryQ.h2b}</span>
            </h2>
            <p className="lp-lead">{t.tryQ.text}</p>
          </div>
          <TryQuestion items={samples} t={t.tryQ} />
        </div>
      </div>
    </section>
  );
}

function Exams({ t, live, exam }: { t: LandingCopy; live: CategoryState; exam: LandingNumbers | null }) {
  const star = exam && exam.title ? { ...exam, title: exam.title } : null;
  const starCategory = star ? LANDING_CATEGORIES.find((c) => live[c.slug] === true) : undefined;
  const next = LANDING_CATEGORIES.filter((c) => live[c.slug] !== true);
  const shown = next.slice(0, 4);
  const rest = next.slice(4);
  const stats = star
    ? [
        ...(typeof star.lessons === "number" && star.lessons > 0 ? [{ k: "lessons", v: star.lessons, l: t.exams.lessons }] : []),
        ...(typeof star.fullMocks === "number" && star.fullMocks > 0 ? [{ k: "full-mocks", v: star.fullMocks, l: t.exams.fullMocks }] : []),
      ]
    : [];
  return (
    <section className="lp-sec lp-sec--tight" aria-labelledby="lp-exams-h" data-landing-section="choose-exam">
      <div className="lp-in">
        <div className="lp-sechead">
          <div>
            <h2 id="lp-exams-h" className="lp-h2">
              {t.exams.h2} <span>{t.exams.h2b}</span>
            </h2>
            <p className="lp-lead">{t.exams.lead}</p>
          </div>
          <Link className="lp-see" href={R.exams} data-category="all">
            {t.exams.allName} <span aria-hidden="true">→</span>
          </Link>
        </div>
        <div className={star ? "lp-examrow" : "lp-examrow lp-examrow--solo"}>
          {star && (
            <article className="lp-star" aria-labelledby="lp-star-h" data-landing-star={star.examSlug} data-category={starCategory?.slug} data-live="true">
              <div className="lp-star__img" aria-hidden="true">
                <span className="lp-role__mark" />
              </div>
              <div className="lp-star__body">
                <div className="lp-star__head">
                  {/* D4: the exam body's NAME badge until the owner confirms the logo */}
                  <span className="lp-star__badge" aria-hidden="true">
                    {starCategory?.name.en ?? star.title}
                  </span>
                  <h3 id="lp-star-h">{star.title}</h3>
                  <span className="lp-tag lp-tag--g">{t.exams.live}</span>
                </div>
                {stats.length > 0 && (
                  <ul className="lp-stats" data-landing-exam-stats="">
                    {stats.map((x) => (
                      <li key={x.k} data-number={x.k}>
                        <b>{fmt(x.v)}</b>
                        <small>{x.l}</small>
                      </li>
                    ))}
                  </ul>
                )}
                {star.modules.length > 0 && (
                  <ul className="lp-tags" aria-label={t.exams.tagsLabel} data-landing-exam-tags="">
                    {star.modules.map((m) => (
                      <li key={m.key}>
                        <Link className="lp-tag lp-tag--n lp-tag--link" href={m.href}>
                          {t.exams.tags[m.key]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <Link className="lp-pill lp-pill--pri lp-star__cta" href={R.examHub(star.examSlug)} data-landing-start-exam={star.examSlug}>
                  {t.exams.start.replace("{EXAM}", star.title)}
                </Link>
              </div>
            </article>
          )}
          {next.length > 0 && (
            <div className="lp-soon" data-landing-coming="">
              <h3>{t.exams.comingNext}</h3>
              <ul>
                {shown.map((c) => (
                  <li key={c.key} className="lp-srow" data-category={c.slug} data-live="false">
                    <span className="lp-srow__img" style={{ background: `var(--cl-grad-${c.slug})` }} aria-hidden="true" />
                    <span className="lp-srow__tx">
                      <b>{c.name[t.lang]}</b>
                      <small>{c.examples[t.lang]}</small>
                    </span>
                    <span className="lp-tag lp-tag--n lp-exam__soon">{t.exams.comingSoon}</span>
                  </li>
                ))}
              </ul>
              {rest.length > 0 && (
                <Link className="lp-see" href={R.exams}>
                  + {rest.map((c) => c.name[t.lang]).join(", ")} <span aria-hidden="true">→</span>
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Pain({ t }: { t: LandingCopy }) {
  return (
    <section className="lp-sec lp-sec--tight" aria-labelledby="lp-pain-h" data-landing-section="pain">
      <div className="lp-in">
        <div className="lp-sechead">
          <div>
            <h2 id="lp-pain-h" className="lp-h2">
              {t.pain.h2} <span>{t.pain.h2b}</span>
            </h2>
            <p className="lp-lead">{t.pain.lead}</p>
          </div>
        </div>
        <ul className="lp-pains">
          {t.pain.items.map((p, i) => (
            <li key={p.quote} className="lp-pain">
              <q>{p.quote}</q>
              <p className="lp-pain__ans">
                <Tick />
                <span>{p.answer}</span>
              </p>
              <div className="lp-snip" aria-hidden="true">
                <b>{p.snippet.title}</b>
                {i === 1 ? (
                  <span className="lp-wtr lp-wtr--flat">
                    <span>{p.snippet.text}</span>
                    <span className="lp-bar">
                      <i style={{ width: "25%" }} />
                    </span>
                  </span>
                ) : (
                  <span className="lp-mu">{p.snippet.text}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * LANDING-LOOP-1 (owner-approved design "Learning Loop Strip" v5): six white step cards on the Cloud band. The DOM and
 * reading order is always 1 → 6 (an <ol>); on desktop CSS grid places them as a loop, 1 2 3 on top and 6 5 4 below, and
 * each card's pointer tab (a decorative ::after) faces the next step. Step 6 is the filled blue card with the "Back to
 * step 1" pill. Phones (≤ 700 px): one column, tabs point down on 1–5. No "→" button: there is no how-it-works page.
 */
function How({ t }: { t: LandingCopy }) {
  return (
    <section className="lp-sec lp-sec--tight lp-sec--cloud" aria-labelledby="lp-how-h" data-landing-section="how">
      <div className="lp-in">
        <div className="lp-sechead">
          <div>
            <h2 id="lp-how-h" className="lp-h2">
              {t.how.h2} <span>{t.how.h2b}</span>
            </h2>
            <p className="lp-lead">{t.how.lead}</p>
          </div>
        </div>
        <ol className="lp-loop" data-landing-loop="">
          {t.how.steps.map((s, i) => (
            <li key={s.title} className={i === 5 ? "lp-loop__c lp-loop__c--last" : "lp-loop__c"} data-loop-step={i + 1}>
              <div className="lp-loop__tp">
                <span className="lp-loop__ic">
                  <Icon icon={STEP_ICONS[i]} size={24} />
                </span>
                <span className="lp-loop__num" aria-hidden="true">
                  {i + 1}
                </span>
              </div>
              <div className="lp-loop__tx">
                <h3 className="lp-loop__t">{s.title}</h3>
                <p className="lp-loop__d">{s.text}</p>
                {i === 5 && (
                  <span className="lp-loop__again">
                    <LandingIcon k="loop" size={15} strokeWidth={2.4} />
                    {t.how.again}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Plans({ t, start, paymentsOn }: { t: LandingCopy; start: StartAction; paymentsOn: boolean }) {
  return (
    <section className="lp-sec lp-sec--tight" aria-labelledby="lp-plans-h" data-landing-section="free-pro">
      <div className="lp-in">
        <div className="lp-sechead">
          <div>
            <h2 id="lp-plans-h" className="lp-h2">
              {t.plans.h2} <span>{t.plans.h2b}</span>
            </h2>
            <p className="lp-lead">{t.plans.lead}</p>
          </div>
        </div>
        <div className="lp-plans">
          <div className="lp-freebar">
            <div>
              <h3>
                {t.plans.free.title} <span>{t.plans.free.titleB}</span>
              </h3>
              <p>{t.plans.free.sub}</p>
              <ul className="lp-freelist">
                {t.plans.free.list.map((l) => (
                  <li key={l}>
                    <Tick />
                    <span>{l}</span>
                  </li>
                ))}
              </ul>
            </div>
            <StartOrDashboard t={t} start={start} where="plans" className="lp-pill lp-pill--pri" />
          </div>
          <div className="lp-procard">
            <h3>
              <span className="lp-tag lp-tag--n">{paymentsOn ? `${t.plans.pro.title} · ${t.plans.pro.tag}` : t.plans.pro.soonTag}</span>
            </h3>
            <p>{t.plans.pro.sub}</p>
            <p className="lp-note">{t.plans.pro.note}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function Library({ t, gallery }: { t: LandingCopy; gallery: GalleryPhoto[] }) {
  const photos = gallery.slice(0, 3);
  return (
    <section className="lp-sec lp-sec--tight" aria-labelledby="lp-lib-h" data-landing-section="library">
      <div className="lp-in">
        <div className={photos.length ? "lp-lib" : "lp-lib lp-lib--text"}>
          <div>
            <p className="lp-eyebrow">{t.library.eyebrow}</p>
            <h2 id="lp-lib-h">
              {t.library.h2} <span>{t.library.h2b}</span>
            </h2>
            <p>{t.library.text}</p>
            <ul className="lp-facts">
              {LANDING_LIBRARY_FACTS[t.lang].map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <p className="lp-pin">
              <LandingIcon k="pin" size={18} />
              {LANDING_FACTS.city[t.lang]}
            </p>
          </div>
          {photos.length > 0 && (
            <ul className={`lp-photos lp-photos--${photos.length}`} aria-label={t.library.photosLabel} data-landing-photos="">
              {photos.map((p) => (
                <li key={p.id} className="lp-ph">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.src} srcSet={p.srcSet} sizes="(max-width: 899px) 100vw, 40vw" alt={p.alt} width={p.width} height={p.height} loading="lazy" decoding="async" />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function Final({ t, start }: { t: LandingCopy; start: StartAction }) {
  return (
    <section className="lp-final" aria-labelledby="lp-final-h" data-landing-section="final-cta">
      <div className="lp-in">
        <div className="lp-final__box">
          <div>
            <h2 id="lp-final-h">
              <b>{t.final.h2}</b>
              {t.final.h2b}
            </h2>
            <p>{t.final.text}</p>
          </div>
          <StartOrDashboard t={t} start={start} where="final" className="lp-pill lp-pill--light" arrow />
        </div>
      </div>
    </section>
  );
}

function Promises({ t }: { t: LandingCopy }) {
  return (
    <section className="lp-sec" aria-labelledby="lp-prom-h" data-landing-section="promises">
      <div className="lp-in">
        <h2 id="lp-prom-h">{t.promises.h2}</h2>
        <p className="lp-lead">{t.promises.lead}</p>
        <ul className="lp-proms">
          {t.promises.items.map((p, i) => (
            <li key={p.title} className="lp-pr">
              <span className={`lp-pr__ic lp-pr__ic--${PROMISE_ICONS[i].tone}`}>
                <LandingIcon k={PROMISE_ICONS[i].k} />
              </span>
              <b>{p.title}</b>
              <p>{p.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Faq({ t }: { t: LandingCopy }) {
  return (
    <section className="lp-sec lp-sec--cloud" aria-labelledby="lp-faq-h" data-landing-section="faq">
      <div className="lp-in">
        <h2 id="lp-faq-h">{t.faq.h2}</h2>
        <div className="lp-faq">
          {t.faq.items.map((f, i) => (
            <details key={f.q} open={i === 0}>
              <summary>
                {f.q}
                <i aria-hidden="true" />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function LandingPageV1({
  t,
  start,
  live,
  detail,
  liveExamNames,
  data,
}: {
  t: LandingCopy;
  start: StartAction;
  live: CategoryState;
  detail: CategoryLive;
  /** the live exams' titles (data-driven eyebrow: "… · SSC CGL live"); [] → the eyebrow names no exam */
  liveExamNames: readonly string[];
  data: LandingV2Data;
}) {
  const firstLive = liveExamNames.map((n) => n.trim()).find(Boolean);
  const eyebrow = firstLive ? `${t.hero.badge} · ${firstLive} ${t.exams.liveSuffix}` : t.hero.badge;
  return (
    <div className={t.lang === "hi" ? "lp lp--hi" : "lp"} lang={t.lang} data-landing="v2">
      <a href="#main-content" className="lp-skip">
        {t.skip}
      </a>
      <Header t={t} start={start} live={live} detail={detail} />
      <main id="main-content">
        <Hero t={t} start={start} eyebrow={eyebrow} data={data} />
        <Try t={t} samples={data.samples} />
        <Exams t={t} live={live} exam={data.exam} />
        <Pain t={t} />
        <How t={t} />
        <Plans t={t} start={start} paymentsOn={data.paymentsOn} />
        <Library t={t} gallery={data.gallery} />
        <Final t={t} start={start} />
        <Promises t={t} />
        <Faq t={t} />
      </main>
      {/* FOOTER-1: THE public footer (no sign-up band here — the landing ends with its own final CTA); Hindi copy on /hi
          only. FOOTER-LISTINGS-1: no language switch in the footer — the header switch is THE switch */}
      <PublicFooter
        t={footerCopy(t.lang)}
        categories={navCategories(navLabels(t.lang), { categories: live, liveShortNames: detail.shortNames, moreComing: detail.moreComing })}
        band={null}
        paymentsEnabled={data.paymentsOn}
      />
    </div>
  );
}
