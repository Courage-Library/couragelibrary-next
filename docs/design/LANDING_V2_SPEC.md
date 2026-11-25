# LANDING-2 — Landing v2 + Header v2 + Footer v2 + Featured page (owner-approved 26 Nov 2026)

Visual references (docs/design/): `landing-v2-reference.html` (pins 0–10, L), `footer-v2-reference.html` (pins 1–7). Design rules: `DESIGN_LANGUAGE` (project doc, summarised in §8). Palette, logo, fonts and brand icons as locked (LANDING_V1, BRAND_ICONS_V1). Decisions #83–#86.

## 0. Non-negotiables
- **Honesty:** every number comes from live data of THIS platform (never pilot numbers) or is hidden. No placeholder text ever ships ("Real photo to be shot", "Image:", lorem). No fake scarcity, no invented testimonials.
- **Only live routes are links.** Not-ready items are muted (no link) or hidden by existing flags.
- No DB schema change in this phase. Reads only, bounded + cached (never block the page; same resilience rules as LANDING-1 / AUTH1 hang gates).
- No emoji. Our palette; **gold is allowed ONLY for coin visuals** (coin token, e.g. `cl-coin-*`), never for buttons/text.
- Exam-body logos: allowed as identifiers (#84); logos containing the State Emblem → name badge until owner's lawyer confirms.
- Images: free-licence or AI (#83), optimised via next/image, alt text, lazy below the fold. Until real assets exist, use brand gradient + logo-triangle motif (never a visible placeholder label).

## 1. Header v2 (visitor header, all public pages) — pins 0, L
- Grid: logo left · **centred nav pill** · actions right.
- Nav: **Exams ▾ · Mock Tests · Current Affairs · Mistake Vault · Memory Lock · Store**. Active item = white raised chip.
  - Mistake Vault / Memory Lock → public feature pages (§5). Memory Lock only if its existing flag is on.
  - **Store** shown only when the store route exists (STORE flag/route check; built in GAMIFY-1). Until then the nav has 5 items.
  - Below ~1200 px: last items fold into **More ▾** (keyboard menu). Phone: existing drawer gets the same items.
- **Language = globe dropdown** ("EN ▾" / "हिं ▾") listing English / हिंदी with a tick on the current one; each option a real link to `/` or `/hi` (keep hreflang). Button + menu semantics, Esc closes, focus returns. Shown on `/` and `/hi` (same rule as today); in the phone drawer.
- Right: Sign in · Start free (signed-in hint → Go to dashboard, existing pre-paint rule).

## 2. Landing v2 (`/` and `/hi`) — pins 1–10
1. **Hero**, two-tone headline (Poppins light + bold part, grey second tone), eyebrow "Free for every aspirant · SSC CGL live" (live part data-driven), sub-line, CTAs **Start free** + **Try a question** (scrolls to §2.4).
2. **Hero visual:** a phone frame rendered in HTML/CSS showing an *example* result (score, delta chip, 3 weak topics with bars, one review item with "Your answer / Correct", "Learn: <topic>" button), labelled visually small "Example" and `aria-hidden` (decorative); behind it a dream-role image card; floating "mistakes saved" card. No layout shift; image `priority` sized.
3. **Numbers strip:** live counts only — registered aspirants, published practice questions, published full mocks, "₹0 to start". Each count read bounded + cached; unknown → that item hidden; strip hidden if < 2 items.
4. **Try a question (no sign-up):** one real published SSC CGL question from a small owner-curated list (config of question ids, validated published + has explanation + topic). Options clickable; on choose → shows correct/incorrect with text labels, explanation, topic, "Learn: <topic>" (only if learning link exists) + "Next question" (cycles the curated list). Client-only reveal of that public sample is acceptable; no attempt rows, no auth. Hidden if no valid curated question.
5. **Choose your exam:** SSC CGL star card (exam logo, role image, live lessons/questions/mocks counts, tags Syllabus · Exam pattern · Previous cut-offs — only those with live routes, "Start SSC CGL free"). Right: **Coming next** list (Banking, Railway, Defence, Police + "Teaching, State PSC →") with category gradient thumbnails. "Notify me" buttons are **NOT** in this phase (needs DB) — show "Coming soon" tag instead. Remove the old "Find your exam" search band.
6. **Pain points** (3 cards) each with a small product snippet (static illustration, aria-hidden).
7. **How it works** once: compact 6-step row with brand icons; remove the circle loop diagram and the duplicate "Har attempt, behtar." under the hero.
8. **Free / Pro compact:** strong Free bar + Start free; Pro = small "opens soon" card while paywall off.
9. **Library:** two-tone heading, chips; **photo grid only when real photos exist** (config list of image paths); otherwise text-only layout.
10. **Final CTA band** (brand gradient). Then existing **Our promises** + **FAQ** (unchanged copy except remove claims that are not backed).
- Hindi `/hi`: same structure, existing Hindi copy patterns; new strings get Hindi translations; UI chrome rule (#82) unchanged.
- Remove: "Find your exam" search band, circle loop diagram, duplicate tagline.

## 3. Footer v2 (PublicFooter) — footer pins 1–7
1. More space above; white footer.
2. **Coins card** ("Earn coins as you prepare · redeem in the Store →") — shown only when coins/Store are live (flag); hidden in this release.
3. **Exams column by category:** SSC (Live tag, link) · Defence · Police · Railway · Banking (grey "Soon" tag, not links until live — data-driven from the same live-category source as NAV) · **All exams ›**.
4. **Prepare:** Mock Tests · Current Affairs · Mistake Vault · Memory Lock · Store (each only when its route/flag is live), with brand icons.
5. **Signature line:** very light large "Har attempt, *behtar.*" + logo mark, `aria-hidden`, wraps on phone. Footer on `/hi` uses the same line (it is the brand tagline).
6. Bottom: socials (unchanged), **same globe language dropdown** on `/` and `/hi`, © · MSME · not-affiliated disclaimer (unchanged).
7. **Company:** About us · **Featured** · Contact · Help centre. Legal column: Privacy · Terms · Refund · Shipping (LEGAL-LINK-1 gate stays).

## 4. Featured page (`/featured`)
- Title "Featured" (two-tone "Featured *in the news*"), intro line.
- Typed config list of entries: `{ title, outlet, type: "article" | "podcast" | "video", date, url, thumbnail? }`. Initial entries:
  - Hypetrics Forward Tracker — "50 Companies Making Their Move Forward" — https://hypetrics.com/forward-tracker/50-companies-making-their-move-forward/
  - Founders Jockey podcast — Courage Library pitch — https://www.youtube.com/watch?v=F56SrPUWiRI
- Cards: outlet, title, type tag, date (owner to confirm dates; hide if unknown), external link (`rel="noopener noreferrer"`, new tab). YouTube thumbnail only via static image file (no third-party embed/script on load); no tracking.
- In sitemap; indexable; JSON-LD optional (skip if unsure).

## 5. Public feature pages
- `/features/mistake-vault` and `/features/memory-lock` (Memory Lock only when its flag is on): heading, 3 benefit points, an illustrative product snippet (static, aria-hidden), "Start free" (signed-in → open the real feature). Indexable, in sitemap.
- Header/footer links for visitors go here; signed-in students go to the real routes.

## 6. Accessibility & quality
One h1 per page; landmarks; menus/dropdowns keyboard + Esc + focus return; 48 px targets; AA contrast (second-tone grey = Slate #5B6070 for text); reduced motion; CLS < 0.1 on `/` and `/hi` at 390 and 1280 (keep LANDING1-PAGES L-8); LCP not worse than today; no Devanagari font on `/` (BRAND2 P-01). Works at 1366×768, 1920×1080, 768×1024, 390×844, 360×740.

## 7. Out of scope
Coins/Store implementation (GAMIFY-1), Notify-me signups (needs DB), student dashboard, role-image production (owner provides; brand fallback meanwhile), SEO-1, testimonials.

## 8. Design language summary (apply everywhere in this release)
Two-tone headings; one hero number per block; number + small grey label; one primary pill per block + small round secondary buttons; white cards radius 20–24 px on Cloud; section header + "See all →"; chips/tags (Live, Soon, New, Free, PRO); muted-not-hidden states where useful; generous spacing.
