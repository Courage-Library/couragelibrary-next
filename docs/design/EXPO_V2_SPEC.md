# EXPO-2 — Expo story v2 (owner-approved 4 Dec 2026)

Visual reference: `docs/design/expo-v2-reference.html` (10 scenes, tap/swipe). Replaces the EXPO-1 scenes on `/expo`. Design rules: DESIGN_LANGUAGE; palette as locked; gold only for coin visuals.

## 0. Non-negotiables
- **Honesty:** every claim must match what is live today. For each scene, Claude Code verifies the feature against production and, if not live, labels it ("Coming soon", "Opens soon", "Example") — never removes the label to look better.
  - Only SSC CGL may be called "Live". Other exams: data-driven from the same live-category source as the nav ("Next"/"Soon").
  - Hindi: use the existing L-11 helper. Show "English + हिंदी" only when published Hindi lessons ≥ 10; otherwise "हिंदी on the way".
  - Pilot numbers (127 of 161 earned coins) only with the word "pilot". Never shown as live counts.
  - Coins: only earn rules that exist or are decided (+20 for finishing a mock, decision #85). Any other rule or Store price is labelled "Example". "Coins have no cash value." Store: "Opens soon".
  - Featured: Hypetrics (6 Sep 2026), Founders Jockey (14 Oct 2026).
- `/expo` stays **noindex**, `X-Frame-Options: DENY`, no third-party scripts, no analytics (no consent banner yet).
- No DB schema change in EXPO-2 itself. Feedback uses FEEDBACK-1 (its migration must be **renumbered** to the next free number and rebased onto current main before any apply).
- No emoji. Reduced motion respected (all motion off, content still complete).

## 1. Frame
- **No site header or footer** on `/expo` (own layout).
- Full-screen phone story (100dvh, safe-area insets). Top: story progress bars (one per scene), logo mark + "Courage Library", "Skip" (jumps to scene 10).
- Navigation: tap right 30% = next, left 30% = back, swipe left/right, arrow keys, and a primary button per scene. Progress bars fill up to the current scene.
- Each scene has its own background from the palette (dark charcoal, white, tint, brand gradient, dark + gold for coins).
- Desktop/tablet: centered phone-width column on a quiet background. Optional `?mode=kiosk` for the table laptop: auto-advance every 8 s (pauses on touch), loops, scene 5 auto-plays a wrong answer.

## 2. Scenes
1. **Mock after mock. Still stuck?** Dark. Three score cards (example), the line draws flat, three questions appear ("Why did I lose marks?", "Which topic is weak?", "What should I study next?"). Button "Show me another way".
2. **Not just a score. A full loop.** 7 nodes around the logo core (Explore, Learn, Practice, Mock, Analyze, Diagnose, Master) light one by one. Core text "Learn smarter. Prepare independently."
3. **Learn a topic once. Use it in every exam.** One lesson card ("Percentage", language line per the Hindi rule) with lines drawing to 5 exam chips (SSC CGL Live; others data-driven Next/Soon).
4. **Feels like exam day.** Dark. Mini exam UI (illustrative, aria-hidden): ticking timer, palette filling, watermark, "Tab switch detected" toast. Chips: Server keeps the clock · Answers autosave · Full screen + tab watch · Real pattern and marking (each verified true).
5. **A wrong answer becomes a lesson.** Interactive, labelled "Example". Static question (price +20% then −20%, answer 4% loss). Wrong → option coral, "Saved to your Mistake Vault", then "Learn: Successive Percentage Change". Right → green + explanation + learn card. Client-only, no attempt rows, no auth. The learn card links to the real lesson only if it is published; otherwise no link.
6. **We bring it back before you forget.** Memory Lock: cards on Day 1/3/7/21, recall bar fills. If Memory Lock is not live for students, tag "Coming soon".
7. **Every effort earns something.** Dark + gold. Spinning coin, balance counts up (example). Earn rules per §0. Three Store items with "Example" prices, "Store opens soon", pilot line, "Coins have no cash value."
8. **AI helps. Humans decide.** Responsible AI pipeline (AI draft → Checks → Human review → Published lights up). Made for Bharat (Hindi rule; "Started as a study library in Kanpur in August 2024"). Featured chips.
9. **One platform. Every dream job.** Brand gradient. Four role tiles (SSC officer, Army & Defence, Police, Railway & Banking): free-licence or AI images from `content/expo/` config when provided; until then icon tiles (never a visible placeholder label). "Built for 50+ government exams. SSC CGL is live today."
10. **Your turn.** "Take today's SSC CGL challenge" → `EXPO_CHALLENGE_MOCK_ID` (button hidden if unset). Feedback: the FEEDBACK-1 form (rating, who you are, what impressed you, recommend, comment) when enabled; otherwise the fallback (link or "talk to our presenters"). "Share with a friend on WhatsApp" (plain wa.me link, no tracking) and "Watch the story again".

## 3. Motion and quality
- CSS transitions/keyframes only (no animation library). Scene enter: content rises in with small staggered delays; per-scene effects as in the reference. Timers cleared on scene change.
- No layout shift; LCP fast on 4G phones (no large images above the fold in scene 1); page JS small (report First Load JS).
- Accessibility: buttons are real buttons, visible focus, `aria-live` for scene changes ("Scene 3 of 10"), decorative visuals `aria-hidden`, text contrast AA, 48 px targets.
- Works at 360×740, 390×844, 768×1024, 1366×768; portrait first.

## 4. Tests
- Offline gate EXPO-2: no site header/footer on /expo; 10 scenes; honesty rules (only CGL "Live", Hindi helper used, "pilot" present with pilot numbers, "Example"/"Opens soon"/"no cash value" present, no unverified earn rule without "Example"); noindex + headers; no external scripts; reduced-motion CSS present; feedback form only when enabled. Negative controls for each.
- Screenshots of all 10 scenes at 390 px (and kiosk mode at 1366) for owner review before push.
- FEEDBACK-1: renumbered migration, full DB sequence (backup, TLS, dry run, owner "go"), its existing gates.

## 5. Out of scope
Coins/Store implementation (GAMIFY-1), real Memory Lock changes, new analytics, new DB tables beyond FEEDBACK-1.
