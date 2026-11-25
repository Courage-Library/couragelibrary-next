import { Suspense } from "react";
import Link from "next/link";
import { ChevronRight, Mail, ShoppingBag } from "lucide-react";
import type { FooterCopy } from "@/content/footer";
import type { NavLabels } from "@/content/nav/labels";
import { LangSwitch } from "@/components/nav/visitor-header";
import { SocialIcon } from "@/components/footer/social-icon";
import { footerEmail, footerLibraryPath, footerSocials } from "@/lib/site/footer-config";
import { FOOTER_ROUTES, footerColumns, trustLine, type FooterCategory, type FooterColumn, type FooterIcon } from "@/lib/site/footer-links";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { isCoinsEnabled } from "@/lib/coins/flag";
import { BRAND_ICONS } from "@/lib/icons/brand-icon-data";
import type { NavFeatures } from "@/lib/nav/visitor-nav";

/**
 * FOOTER-1 — THE public footer (owner spec docs/design/FOOTER_V1_SPEC.md §2, 23 Nov 2026), one shared server component
 * for every visitor page: the landing (/ and /hi), the cached public shell and the per-request visitor pages (auth and
 * legal included). Never inside a live exam, never for a signed-in student (StudentFooter).
 *   1 sign-up band (not on / and /hi, never on auth pages; hidden when signed in by CSS; never waits on a read —
 *     "Start free" only with a sign-up state already resolved, else "Explore exams")
 *   2 brand block (logo lockup, tagline, contact e-mail ONLY when configured) · 3 library line (configured path only)
 *   4 four columns in <nav aria-label="Footer"> — only live routes are links; not-ready items muted, never links
 *   5 trust line (Razorpay only while payments are on) + the not-affiliated line · 6 configured socials only
 *   7 EN | हिंदी only on / and /hi (THE header switch)
 * LANDING-2 footer v2 (docs/design/LANDING_V2_SPEC.md §3): white, more space above; the coins card ONLY while coins are
 * on (hidden this release); Exams by category with Live / Soon tags; Prepare = the header's features behind the SAME
 * flags; Company + Featured; a Legal column; the decorative signature line "Har attempt, behtar." (aria-hidden); the
 * same globe language menu as the header (opens upward here).
 * No JavaScript needed: real <a> links, CSS layout (app/footer.css). cl-* tokens only; no emoji (SVG line icons).
 */
const MARK = "/brand/courage-library-logo-suite/svg/mark.svg";
const LOGO = "/brand/courage-library-logo-suite/svg/logo-horizontal.svg";
const LOGO_RATIO = 694.36 / 148;

export interface PublicFooterProps {
  t: FooterCopy;
  categories: FooterCategory[] | Promise<FooterCategory[]>;
  /**
   * null = no band. `open` is a VALUE, never a promise (owner, FOOTER-1 R-6 follow-up): the band never waits on a DB /
   * auth / settings read. The cached public pages pass the sign-up state they already resolved before rendering (ISR,
   * no request-time read); per-request pages pass false → "Explore exams" (the safe default). A signed-in visitor's band
   * is hidden by CSS only (the pre-paint data-auth hint) — authHint.
   */
  band: { open: boolean; authHint: boolean } | null;
  /** THE header switch labels — only on / and /hi */
  langSwitch: NavLabels | null;
  paymentsEnabled: boolean;
  year?: number;
}

export function PublicFooter({ t, categories, band, langSwitch, paymentsEnabled, year = new Date().getFullYear() }: PublicFooterProps) {
  const email = footerEmail();
  const library = footerLibraryPath();
  const socials = footerSocials();
  // the SAME flags the visitor header reads (server-side, env only — no DB / auth read)
  const features: NavFeatures = { memoryLock: isMemoryLockEnabled(), store: isCoinsEnabled() };
  return (
    <>
      {band && (
        <aside className={band.authHint ? "cl-ft-band auth-out" : "cl-ft-band"} aria-labelledby="cl-ft-band-h" data-footer-band="">
          <div className="cl-ft-band__in">
            <div>
              <h2 id="cl-ft-band-h" className="cl-ft-band__h">
                {t.bandTitle}
              </h2>
              <p className="cl-ft-band__p">{t.bandText}</p>
            </div>
            <Link className="cl-ft-band__cta" href={band.open ? FOOTER_ROUTES.signUp : FOOTER_ROUTES.exams} data-footer-start={band.open ? "signup" : "explore"}>
              {band.open ? t.startFree : t.exploreExams}
            </Link>
          </div>
        </aside>
      )}
      <footer className="cl-ft" lang={t.lang} data-footer="public">
        <div className="cl-ft__in">
          <div className="cl-ft__top">
            <div className="cl-ft__brand">
              <Link href={t.lang === "hi" ? "/hi" : "/"} className="cl-ft__logo" aria-label="Courage Library">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={LOGO} alt="" width={Math.round(LOGO_RATIO * 28)} height={28} loading="lazy" decoding="async" />
              </Link>
              <p className="cl-ft__tag" lang="en">
                {t.tagline}
              </p>
              {library && (
                <Link href={library} className="cl-ft__lib" data-footer-library="">
                  {t.library} <ChevronRight aria-hidden="true" className="cl-ft__ic" />
                </Link>
              )}
              {features.store && (
                <Link href={FOOTER_ROUTES.store} className="cl-ft__coins" data-footer-coins="">
                  <span className="cl-ft__coin" aria-hidden="true">
                    C
                  </span>
                  <span>
                    <b>{t.coinsTitle}</b>
                    <span>{t.coinsText}</span>
                  </span>
                </Link>
              )}
              {email && (
                <a href={`mailto:${email}`} className="cl-ft__mail" data-footer-email="">
                  <Mail aria-hidden="true" className="cl-ft__ic" /> {email}
                </a>
              )}
            </div>
            <nav aria-label={t.footerNav} className="cl-ft__cols" data-footer-nav="">
              <ColumnsSlot t={t} categories={categories} features={features} />
            </nav>
          </div>
          <p className="cl-ft__sig" aria-hidden="true" data-footer-signature="">
            <span>
              {t.signatureA} <span className="cl-ft__sig-b">{t.signatureB}</span>
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={MARK} alt="" width={86} height={86} loading="lazy" decoding="async" className="cl-ft__sig-mark" />
          </p>
          <div className="cl-ft__bot">
            {socials.length > 0 && (
              <ul className="cl-ft__soc" aria-label={t.socialNav} data-footer-social="">
                {socials.map((s) => (
                  <li key={s.key}>
                    <a href={s.href} target="_blank" rel="noopener noreferrer" aria-label={t.socialOn(s.label)} className="cl-ft__soc-a">
                      <SocialIcon network={s.key} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {langSwitch && <LangSwitch t={langSwitch} className="cl-vh__lang cl-ft__lang" />}
            <div className="cl-ft__legal">
              <p data-footer-trust="">{trustLine(t, year, paymentsEnabled)}</p>
              <p className="cl-ft__aff" data-not-affiliated="">
                {t.notAffiliated}
              </p>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}

function ItemIcon({ name }: { name: FooterIcon }) {
  if (name === "store") return <ShoppingBag aria-hidden="true" className="cl-ft__ic" strokeWidth={1.75} />;
  // the brand icon, idle (outline) — server-rendered, no client JavaScript
  const shape = BRAND_ICONS[name];
  return (
    <svg className="cl-ft__ic cl-ft__bi" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-brand-icon={name}>
      {shape.outlines.map((d) => (
        <path key={d} d={d} />
      ))}
      {shape.depth && <path d={shape.depth.d} transform={shape.depth.transform} />}
      <path d={shape.triangle.d} transform={shape.triangle.transform} />
    </svg>
  );
}

function Column({ c, t }: { c: FooterColumn; t: FooterCopy }) {
  return (
    <div className="cl-ft__col" data-footer-col={c.key}>
      <h2 className="cl-ft__h">{c.heading}</h2>
      <ul>
        {c.items.map((it) =>
          it.href ? (
            <li key={`${c.key}-${it.label}`}>
              <Link href={it.href} className={it.more ? "cl-ft__a cl-ft__a--more" : it.live ? "cl-ft__a cl-ft__a--live" : "cl-ft__a"}>
                {it.icon && <ItemIcon name={it.icon} />}
                {it.label}
                {it.live && (
                  <span className="cl-ft__tag cl-ft__tag--live" data-footer-live="">
                    {t.live}
                  </span>
                )}
                {it.more && <ChevronRight aria-hidden="true" className="cl-ft__ic" />}
              </Link>
            </li>
          ) : (
            <li key={`${c.key}-${it.label}`}>
              <span className="cl-ft__a cl-ft__a--soon" data-footer-soon="">
                {it.label} <span className="cl-ft__tag">{t.soon}</span>
              </span>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function Columns({ t, categories, features }: { t: FooterCopy; categories: FooterCategory[]; features: NavFeatures }) {
  return (
    <>
      {footerColumns(t, categories, { features }).map((c) => (
        <Column key={c.key} c={c} t={t} />
      ))}
    </>
  );
}

/** the Exams column streams when the live read is still running (the rest of the footer never waits) */
function ColumnsSlot({ t, categories, features }: { t: FooterCopy; categories: FooterCategory[] | Promise<FooterCategory[]>; features: NavFeatures }) {
  if (!(categories instanceof Promise)) return <Columns t={t} categories={categories} features={features} />;
  return (
    <Suspense fallback={<Columns t={t} categories={[]} features={features} />}>
      <ResolvedColumns t={t} categories={categories} features={features} />
    </Suspense>
  );
}
async function ResolvedColumns({ t, categories, features }: { t: FooterCopy; categories: Promise<FooterCategory[]>; features: NavFeatures }) {
  return <Columns t={t} categories={await categories.catch(() => [])} features={features} />;
}
