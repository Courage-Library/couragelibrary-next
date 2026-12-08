"use client";

import { useEffect, useState } from "react";
import type { FooterListing } from "@/lib/site/footer-config";

/**
 * FOOTER-LISTINGS-1 — the "Find us on" spot in the public footer's bottom row (after the social icons). ONE listing is
 * visible at a time and fades to the next every 2.5 s; hover or keyboard focus pauses it.
 *   - every listing is a real <a> in the server HTML at all times (crawlers and the Aura++ verifier read the HTML); only
 *     the visibility changes. Plain text, target _blank, rel="noopener" (never nofollow — the Aura++ verification).
 *   - one list, no duplicate: screen readers get every link (nothing is aria-hidden); each link stays in the tab order
 *     and focusing one shows it (and pauses the rotation). No aria-live — the rotation is never announced.
 *   - prefers-reduced-motion: no rotation; app/footer.css shows the whole list inline, separated by " · ".
 *   - no listings → nothing.
 */
export const LISTINGS_ROTATE_MS = 2500;

export function FooterListings({ label, navLabel, listings }: { label: string; navLabel: string; listings: readonly FooterListing[] }) {
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const count = listings.length;
  const paused = hover || focus || reduced || count < 2;
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setActive((i) => (i + 1) % count), LISTINGS_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [paused, count]);

  if (count === 0) return null;
  return (
    <nav aria-label={navLabel} className="cl-ft__lst" data-footer-listings="">
      <span className="cl-ft__lst-k">{label}</span>
      <ul
        className="cl-ft__lst-ul"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setFocus(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
        }}
      >
        {listings.map((l, i) => (
          <li key={l.key} className="cl-ft__lst-li" data-on={i === active % count ? "" : undefined}>
            <a href={l.href} target="_blank" rel="noopener" className="cl-ft__lst-a" data-footer-listing={l.key} onFocus={() => setActive(i)}>
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
