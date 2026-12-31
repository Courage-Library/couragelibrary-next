# RESILIENCE-AUDIT — risk-ranked matrix (read-only, 31 Dec 2026)

Code audited: origin/main **966f0d07** (a scratch checkout, removed after the audit). No code change, no DB read or
write, no push, no build. Paths are relative to the repo root; line numbers are as of 966f0d07.

**Owner decisions (31 Dec 2026, RESIL-MOCK brief).** D1: RESIL-MOCK first = R1–R7 (lane RESIL-MOCK, branch
`feat/resil-mock`). D2: R2 needs ONE live dispatch. D3: answers the server did not receive before the deadline are NOT
accepted; the student is told exactly which and how many (server authoritative, device clock never trusted). D10: this
file lives in `docs/ops/`; every risk has a backlog entry (`docs/ops/BACKLOG.md` RESILIENCE-AUDIT; R8–R14 in the
PAYMENTS-GO-LIVE checklist with CRON-TO-CF). D4 is settled by the brief's no-migration rule (app-level R3 repair, no DB
change). D5–D9 (owner, with the RESIL-MOCK "release"): D5 keep the neutral success message, one generic
"couldn't send right now" on a temporary send failure for every e-mail, no code-try refund; D6 limit per hashed e-mail
(strict) + per IP (looser) — D5 + D6 = lane AUTH-RESIL; D7 lesson images via our own domain, no Supabase custom domain
now; D8 HSTS in next.config.ts (max-age=31536000, no includeSubDomains, no preload) and D9 delete the dead AI code, both
in RESIL-ACCESS.

**Evidence levels.** V = verified by reading the code (the top items were re-read by me, not only by a reviewer).
R = reproduced by a local run. I = inferred from framework/platform behaviour.

**Local checks run.**
- Offline gates, all pass: PAY1-B3 8/8, B4 9/9, B5 10/10, B6 5/5, B7 5/5, P1 13/13, F9B-PAYMENTS 11/11, EXAM-FINALIZE-1 8/8,
  SILENT-FAIL-1 5/5, EXAM-READ-404 3/3, PUBLIC-READ-404 4/4.
- SESSION-RACE-1 was not run: it needs the repo's own node_modules. That is a local setup limit, not a failure.
- Two simulations of `lib/assessment/answer-sync.ts` on a fake clock and a fake server (byte-identical copy of main's file):
  - sim1: two quick taps → server holds the OLDER answer, UI says "saved", device queue empty.
  - sim2: the save gets a 409 (lost session) → status "closed", the later answer is neither sent nor kept.
- One anonymous `HEAD /` on production: no `Strict-Transport-Security` header.

**Production switches today** (`wrangler.jsonc` vars): PAYMENTS_ENABLED / PRO_ENABLED **false**, COINS_ENABLED unset
(= off), AUTH_CAPTCHA **true**, AUTH_GOOGLE **true**, ONBOARDING **true**, EXAM_FINALIZE **true**, ADMIN_MFA_REQUIRED
**true**; LIVE_TESTS / battles / courses / adaptive default off.

Priority order used: money → mock answers / attempt integrity → authorization → data preservation → the rest.
"LIVE" = affects students on production today. "GO-LIVE" = blocks the payments go-live (PAY-1 B8). "FLAG" = only behind a
switch that is off.

---

## Tier 1 — mock answers and attempt integrity (LIVE)

### R1 · Two quick taps on a slow network store the older answer while the screen says "Saved" (cat 1, 2)
- **Where:**
  - `lib/assessment/answer-sync.ts:52-63`: `send()` has no in-flight check.
  - `:100-104`: `save()` re-schedules after 150 ms, so a second POST for the same question goes out while the first is still in flight.
  - `services/assessment.service.ts:1602-1613`: an upsert where whichever write arrives last wins (no sequence number).
- **Now:** A in flight, then B saved; B lands, then A lands. The server keeps A. B's completion deletes the pending entry, and A's completion finds nothing to re-send. **R (sim1).**
- **Impact:** the wrong option is scored with no warning. This is mock integrity.
- **Fix (S):** in `send()`, `if (p.inFlight) return`. The completion branch already re-sends when the version changed (`:77-82`). Optional (M): a `client_seq` column, so the server accepts only a higher sequence.
- **Test:** a new engine case in `scripts/test_f3_player.cjs`: A in flight + B → exactly one POST; A lands → B sent → server ends on B. Negative control: the current code fails it.
- **Size:** S.

### R2 · A lost session looks like "time over": later answers are dropped and queued ones deleted (cat 7)
- **Where:**
  - `services/assessment.service.ts:1595-1596`: an RLS read with no session finds no row → `"closed"`.
  - `app/api/assessment/save-answer/route.ts:31` → 409 ATTEMPT_CLOSED.
  - `answer-sync.ts:68-72`: closed for good. `:100`: `save()` returns before `keep()`, so new answers are not even kept on the device.
  - `lib/assessment/offline-queue.ts:132-133`: a 409 dequeues.
  - The submit returns 200 `{success:false,error:"Unauthorized"}` (`assessment.service.ts:1702`). The player then loops "Your answers are kept. Please try again." (`player-client.tsx:936`) with no sign-in path.
  - The chip says "Time is over — saving stopped" (`player-client.tsx:1662`) while the timer still runs.
- **When:** sign-out on another device (SIGNED-IN-DEVICES lets students do this), a revoked or expired refresh token, (I) a failed refresh inside the route. **V + R (sim2).**
- **Impact:** answers silently lost mid-mock, plus a false "time over".
- **Fix (M):**
  - save-answer, position and submit check the session first: none → 401 AUTH_REQUIRED, read error → 503. 409 stays only for a real closed attempt.
  - Client, on 401: a "signed out" state, keep queueing on the device, a banner with "Sign in (new tab)", `flushAll` on focus, never dequeue on 401. Submit gets its own 401 copy.
- **Test:**
  - `test_f3_player.cjs`: no session → 401; engine 401 → not closed and the answer kept; offline-queue 401 → not dequeued.
  - Update the PR-01 pin in `test_player_resume.cjs` (it pins "missing attempt = closed").
- **Size:** M. Auth-adjacent: whether it needs a live dispatch under SPEED-RULES-1 is an owner decision (D2).

### R3 · A submit that fails partway leaves the attempt "in progress" with a result; retries never repair it (cat 1, 9)
- **Where:** `submitTestAttempt`:
  1. Insert `test_results` (`:1866`).
  2. Insert `section_results` with errors unchecked (`:1899`).
  3. Update status; the error is only logged (`:1915-1920`).
  - A retry hits 23505 and returns the old result id at once (`:1885-1889`), so the status is never set.
  - The sweep reads oldest first (`:1641-1651`: 800 → 200 rows) and keeps re-picking these stuck rows. **V** (Worker cut on client disconnect: I).
- **Impact:** the attempt stays resumable before its deadline and accepts saves, and a resubmit returns the old score. Vault, coins and section results are missing. More than 200 stuck rows starve the nightly finalize of new expired attempts.
- **Fix:** (S) on both the 23505 path and the idempotent path, set status = submitted with a conditional update and backfill missing section results. (M) move the scoring writes into one SQL function (DB change → backup, migration, live gates).
- **Test:** extend `scripts/test_exam_finalize1.cjs` (in-memory mock):
  - the status update fails → retry → status submitted;
  - 201 stuck rows → a new expired attempt still finalizes.
- **Size:** S / M.

### R4 · No request timeouts in the mock player (cat 4, 2)
- **Where:** save `player-client.tsx:214`, submit `:921`, queue flush `offline-queue.ts:114`; no AbortController anywhere.
  - Server: only `/auth/v1/` has a timeout (`lib/supabase/auth-fetch.ts:12-20`).
  - A save makes three DB round trips in a row (`assessment.service.ts:1595,1597,1602`). **V** (how long a real hang lasts: I).
- **Impact:** a hung save stays "Saving…" forever and is never retried, and with R1 more sends pile up. The "Submitting your test" overlay has no button until an error arrives (`:1598-1615`).
- **Fix:** an AbortController on save (~15 s) and submit (~45 s) that counts as a failure, so the existing backoff takes over. After N s the overlay shows "Still trying…" + Retry.
- **Test:** engine test with a POST that never resolves + a fake timer → status "retrying". Drain test with a hanging flush → returns within budget.
- **Size:** S–M.

### R5 · The countdown can run later than the server deadline (cat 2, 7)
- **Where:**
  - The countdown is anchored at hydration, not at server render (`player-client.tsx:84-86`; the comment says so).
  - It is anchored once on `performance.now` (`lib/assessment/timer.ts:213`, `assessment-timer.tsx:39`) and never re-checked with the server.
  - The server refuses saves after deadline + 30 s (`assessment.service.ts:1600`, RLS migration 099). **V** (sleep behaviour: I).
- **Impact:** on 3G or after phone sleep the timer shows time left while the server has closed. The last answers are lost and auto-submit fires late.
- **Fix:** a small GET for the remaining time, called after start and on `visibilitychange` / `online`; re-anchor if more than 2 s off.
- **Test:** a pure re-anchor helper unit test + a PR-03 extension in `test_player_resume.cjs`.
- **Size:** S.

### R6 · The error screen inside the exam console sends students out, and "Try Again" doesn't recover (cat 9)
- **Where:**
  - `app/(exam)/error.tsx` → the generic `components/errors/error-content.tsx:30-46`: "An unexpected error occurred while loading this page"; Try Again = `reset()` only (`:42`); Go Home = `location.href="/"`.
  - No component-level error boundary anywhere (grep `getDerivedStateFromError|componentDidCatch` → none), so one malformed question takes the whole console down. **V** (that `reset()` alone re-renders stale server data and repeats a server error: I, Next 15).
- **Impact:** the student believes the answers are gone; "Go Home" leaves the test while the clock runs.
- **Fix:**
  - An exam-specific error screen: "Your answers are saved. Resume test", with `router.refresh()` + `reset()` (or `location.reload()`) and no Go Home while an attempt is open.
  - A small boundary around `QuestionRenderer` / `QuestionOptions`: "This question couldn't be shown — go to the next one".
  - The shared `ErrorContent` also gets `router.refresh()` (9c, site-wide).
- **Test:** an exam fixture with a deliberately malformed question → palette and timer survive. A fixture that throws → Resume reloads and the answered count matches.
- **Size:** M (exam screen + boundary), S (refresh fix).

### R7 · Offline when time runs out: undelivered answers are dropped silently (cat 1, 7) — owner decision
- **Where:**
  - Saves after deadline + 30 s are refused.
  - Auto-submit scores without them and clears the device queue (`player-client.tsx:930`).
  - 10 retries over ~3.5 min (`lib/assessment/submit-flush.ts:200-204`), then the cron or finalize-on-read scores what was saved. **V.**
- **Impact:** the student doesn't know answers were lost.
- **Fix:** at least tell them ("N answers made offline were not delivered") (S). Accepting late answers is a policy call because device time can't be trusted (D3).
- **Size:** S (copy).

## Tier 2 — money (GO-LIVE blockers; payments are off today)

Already strong:
- one fulfil path under `FOR UPDATE` + a per-user advisory lock (migration 082:438-460);
- UNIQUE on gateway order, payment, idempotency key, webhook event, entitlement per order and receipt per order;
- HMAC with timingSafeEqual on the raw body;
- capture only in verify and reconcile;
- refunds idempotent per refund id and capped;
- reconcile lease;
- old billing routes answer 410.

The items below are the gaps.

### R8 · A brief DB read error during the webhook marks a PAID event IGNORED for good (cat 6, 9)
- **Where:**
  - `lib/payments/pro-server.ts:36-37`: a lookup error is logged, then returns `null`.
  - `lib/payments/pro-flows.ts:289-292`: `!order` → `finish("IGNORED","NOT_A_PRO_ORDER")` + 200.
  - `pro-server.ts:49`: a redelivered IGNORED event is answered DONE. **V.**
- **Impact:** money taken, Pro missing until reconcile, which runs every 5.5–11 h on GitHub today (CRON-TO-CF).
- **Fix:** tell not-found apart from error; on error → FAILED + 5xx so Razorpay retries.
- **Test:** an F9B-PAYMENTS case with a lookup that errors → 5xx, event FAILED, redelivery fulfils.
- **Size:** S.

### R9 · Reload after "payment received, confirming" offers Pay again → a real double charge (cat 1, 6)
- **Where:**
  - The idempotency key lives in a per-page-view `useRef` (`app/(site)/pricing/pricing-client.tsx:145-146`).
  - The pending copy promises "You will not be charged twice" (`:69-70`).
  - `fn_create_pro_order` dedupes only on the same key (migration 182:352-373).
  - A second Yearly purchase stacks from the current end (`v_start := GREATEST(now, v_end)`, :476) and is recorded as a normal sale, not PRO_DOUBLE_CHARGE. **V.**
- **Impact:** a double charge, made more likely by R8 or R10.
- **Fix:** before creating a new order, check the student's PENDING orders from the last 30–60 min with Razorpay (`reconcileOrder` logic); fulfil if paid; show "your payment is being confirmed" on /pricing.
- **Test:** an offline flow: order 1 PENDING + captured, `createProOrder` with a new key → order 1 fulfilled or PAYMENT_PENDING, no second order.
- **Size:** M.

### R10 · Old FAILED orders starve the reconcile safety net (cat 6)
- **Where:**
  - `pro-server.ts:329-333`: PENDING + FAILED, oldest first, 7-day look-back.
  - `pro-flows.ts:305`: batch 20.
  - `:359-368`: an unpaid FAILED order returns "waiting" and stays a candidate. **V.**
- **Impact:** with more than 20 abandoned checkouts in 7 days, newer paid orders are never reached.
- **Fix:** PENDING first; FAILED in a shorter window or with a `next_check_at` backoff. Update the pin at `test_pay1_b4.cjs:272`.
- **Test:** 25 old unpaid FAILED orders + 1 newer PENDING order with a captured payment → fulfilled in one run.
- **Size:** S–M.

### R11 · The verify screen says "Pro will appear" for terminal refusals, and the verify call has no timeout (cat 4, 9)
- **Where:**
  - `pricing-client.tsx:166-168`: every non-ok answer → VERIFY_PENDING, including NOTHING_TO_GRANT (refund due), ORDER_ALREADY_PAID, AMOUNT_MISMATCH.
  - The verify `fetch` has no AbortController. **V.**
- **Impact:** told Pro is coming when a refund is coming; an endless spinner invites paying again.
- **Fix:** a code-to-copy map ("Payment received — it will be refunded. Ref …") + a 15 s client timeout that falls back to VERIFY_PENDING.
- **Test:** an offline source pin for the map and the abort timer.
- **Size:** S.

### R12 · Razorpay API calls have no timeout (cat 4)
- **Where:**
  - `lib/payments/razorpay-core.ts:160-165`: `cfg.fetch` with no signal.
  - `app/api/cron/reconcile/route.ts:16`: `maxDuration=60` is a Vercel setting (no effect on Workers: I).
  - 20 slow calls can outrun the 240 s lease and the 90 s curl. **V** (runtime: I).
- **Fix:** ~10 s AbortController → `RazorpayApiError(504,"TIMEOUT")`; reconcile stops the batch before the lease ends.
- **Test:** `createRazorpayApi` with a never-resolving fetch → rejects in time → GATEWAY_UNAVAILABLE.
- **Size:** S.

### R13 · "Couldn't reach the payment provider" → Retry is blocked for 30 min (cat 4, 6)
- **Where:** `pro-flows.ts:126`: an existing CREATED order with no gateway order id → ORDER_IN_PROGRESS. After 30 min (082:392) the answer is IDEMPOTENCY_KEY_USED. **V.**
- **Impact:** checkout stuck; no money risk.
- **Fix:** an existing CREATED order with no gateway id → create and attach. Already race-safe: `fn_attach_gateway_order` updates only `WHERE gateway_order_id IS NULL`.
- **Test:** F9B case: the first create throws → retry with the same key returns a gateway order.
- **Size:** S.

### R14 · The webhook answers 400/409 for refusals that will never succeed (cat 6)
- **Where:** `pro-flows.ts:265-269, 295-297`. Razorpay re-delivers and may disable a webhook that keeps failing (I). Harmless downstream.
- **Fix:** record the refusal → 200 with an outcome; 5xx only for temporary errors.
- **Size:** S.

(CRON-TO-CF is already a go-live requirement in the backlog and is not repeated here.)

## Tier 3 — authorization / entitlement messaging

### R15 · `/api/store/redeem` works while coins are paused, can double-spend, and can over-claim stock (cat 6, auth) — LIVE exposure depends on balances
- **Where:**
  - `app/api/store/redeem/route.ts:6-22`: no `isCoinsEnabled()` check (only the page has one, `app/(site)/store/page.tsx:25`), no `is_locked` check.
  - `services/gamification.service.ts`:
    - balance read and checked in the app (`:973-974`);
    - ledger key `claim_${id}_${user}_${Date.now()}` (`:995`), which never dedupes;
    - wallet written back as an absolute value with no lock (`:1037`); a failure is only logged (`:1043`);
    - stock set to `stock_quantity - 1` (`:1076`). **V.**
- **Impact:** any signed-in student with a legacy balance can POST redemptions today. Two parallel or retried POSTs give two rewards for one debit, and physical stock can be over-claimed.
- **Fix:** (S, now) 404 while coins are off. (M) one SQL transaction with `FOR UPDATE` on wallet and catalogue + a client idempotency key. `fn_claim_reward_item` (migration 20260824000006:379) already locks both; check its current definition and grants first.
- **Test:** an offline source pin (flag check present, no `Date.now()` key) + a fixture race where 2 parallel calls leave 1 claim.
- **Size:** S + M. (The owner can check exposure, i.e. any wallet with a balance and any active catalogue item, in a read-only DB session.)

### R16 · An access-check error shows "This lesson is part of Courage Library PRO — See PRO" (cat 10, money-adjacent) — LIVE
- **Where:**
  - `lib/access/policy.ts:55-75`: on any error every key stays DENIED + PRO (deliberately fail-closed).
  - `services/learning/learning-resolver.service.ts:196-200` → `is_locked`.
  - `app/(site)/articles/[slug]/page.tsx:130-137`: the upsell + /billing. **V.**
- **Impact:** with PRO off today, a DB hiccup labels **free** lessons as PRO and sends students to /billing; after go-live it tells Pro students to buy again. Locking is right; the message is wrong.
- **Fix:** a three-state answer (allowed / denied / unknown); unknown → locked with "We couldn't check your access — retry", no /billing link.
- **Test:** an offline RPC stub that errors → "unknown", no `/billing` link (extend the lesson-access gate).
- **Size:** M (S if copy-only via a flag).

### R17 · A lost admin MFA (aal2) session reads "You do not have permission" (cat 7)
- **Where:** `lib/auth/require-admin.ts:90` throws with the MFA message; `guardAdminAction:158` replaces it with the generic forbidden text. Form state is kept. **V.**
- **Fix:** an MFA_REQUIRED code + a `/admin/mfa?next=` link.
- **Test:** a guard unit test that the MFA message survives.
- **Size:** S.

## Tier 4 — data preservation (typed input)

### R18 · A network drop or captive-portal reply during a server action replaces the page with "Something went wrong" (cat 1, 3)
- **Where:**
  - Next 15.5 `server-action-reducer` throws on a non-RSC reply (portal HTML) or a failed fetch → React 19 passes it to the nearest error boundary (I).
  - Unguarded callers: 12 `useActionState` forms (login, signup, forgot / update password, code screen, delete-confirm, admin) and `startTransition` without catch in `app/(site)/onboarding/onboarding-wizard.tsx:203` (onboarding is ON), `components/assessment/mock-test-dashboard-view.tsx:85`, `components/auth/google-signin-button.tsx:73`.
  - `error-content.tsx` never checks `navigator.onLine`. **V + I.**
- **Impact:** the wrong blame ("error loading this page"); onboarding answers and the typed email are lost.
- **Fix:**
  - A `safeAction()` wrapper → `{ok:false, code:"network"}`. The pattern already exists in `components/practice/practice-runner.tsx:137-138`.
  - Network-aware copy in ErrorContent ("You seem to be offline or on Wi-Fi that needs a sign-in page. Nothing was sent.").
- **Test:** a fixture + Playwright `setOffline(true)` and `route.fulfill(text/html)` on the action POST → the form stays filled and shows the network line, with no error boundary.
- **Size:** M.

### R19 · Admin editors can lose work when a save hits a network or session failure (cat 7)
- **Where:**
  - Awaited saves with no try/catch inside `startTransition`: `components/admin/lessons/lesson-editor.tsx:105-113`, `components/admin/questions/type-question-form.tsx:115-121`.
  - The middleware redirects every method on /admin with no session (`lib/supabase/middleware.ts:81`).
  - No drafts kept. **I** (not run).
- **Fix:** try/catch keeps the state + "Not saved — sign in again (new tab)"; draft autosave for the lesson and question editors; 401 instead of a redirect for /admin POSTs (auth change).
- **Test:** an admin fixture with an action stub that rejects → content survives.
- **Size:** M.

### R20 · Client callers parse JSON before checking the status (cat 3, 9)
- **Where:** `components/store/redeem-modal.tsx:78`, `components/gamification/streak-recovery-modal.tsx:57`, `app/(site)/descriptive/[id]/write/writing-client.tsx:65`, `app/(site)/courses/[slug]/learn/course-player-client.tsx:100`, community and battles clients, admin CA studio. All are in try/catch. **V.**
- **Impact:** a 502/504 HTML page → "Network error, try again" even when the server did the work. Combined with R15 or the streak key (`streak-recovery-modal.tsx:53`, `Date.now()`), a retry can double-spend coins.
- **Fix:** a shared `fetchJson` (checks ok + content type, typed "may have gone through" error).
- **Test:** an offline unit test with an HTML 502.
- **Size:** M.

## Tier 5 — restricted / slow networks

| # | Case (cat) | Where · evidence | Now → impact | Fix | Test | Size |
|---|---|---|---|---|---|---|
| R21 | Turnstile blocked → can't sign in / sign up / reset; Retry is a no-op (3) — LIVE | `components/auth/turnstile-widget.tsx:158` Script with no onError; `reset()` acts only if a widget exists (`:125`); `use-captcha-gate.ts:8` 8 s wait; the Google fallback slot also has no onError (`google-signin-button.tsx:102-106`). V | Ad-blocker or school DNS filter → stuck after 8 s; "Continue with Google" scrolls to an empty slot | onError on both Scripts; Retry re-injects the script or offers "Reload page"; a Google "couldn't load on this network" line | Playwright fixture with `route.abort` on the captcha and Google hosts → card within 9 s, Retry changes state, Google notice shown | S |
| R22 | Worker → Supabase data reads have no timeout (2, 4) — LIVE | `lib/supabase/auth-fetch.ts:8-20` only `/auth/v1/`; every signed-in page awaits `getAccess()` → `rpc("fn_my_access")` (`lib/auth/access.ts:86-97`, `components/shell/app-shell.tsx:41`). V; Workers wait on I/O without CPU: I | A slow Supabase → long white wait | ~8 s timeout for GET/HEAD reads only (never abort writes or RPC POSTs blindly: they may have committed) → typed error → "Connection problem, try again" | Unit test like the auth-fetch one: a never-resolving GET aborts at the cap, a POST passes through | M |
| R23 | Password reset and code resend report "sent" during an outage; failed code checks use up tries (3, 4) — LIVE, owner decision | `app/(site)/auth/actions.ts:176-186` ("still answer success-shaped"), `otp-actions.ts:118-123`; `codeAttempt("claim")` before `verifyOtp` (`otp-actions.ts:72-80`), with no refund on a transient error. V | Waits for a mail that never comes; 5 network failures → "Too many tries" | Transient error → `fail("generic")` (sign-in already does this, `actions.ts:79`; address-independent); refund a try on a transient verify error (DB fn change → live gates) | Unit test with a fake client returning a retryable fetch error → `generic`, no `resetAfterSend` | S (+DB) |
| R24 | One OTP rate limit per IP on hostel/college NAT and mobile CGNAT (3) — owner decision | `lib/auth/otp-attempts.ts:23-25` send 5/60 s, verify 20, keyed on `cf-connecting-ip` (`:74`). V code / I impact | A class signing up on one Wi-Fi gets "Too many attempts" | Key on IP + email HMAC, or raise the limits (the per-code 5 tries stay the real guard) | Key-function unit test | S |
| R25 | Lesson images are 1 h signed links to the Supabase host, cached 30 min, with no fallback (3, 8) | `services/learning/learning-resolver.service.ts:295` `createSignedUrl(a, 3600)` inside `unstable_cache(revalidate 1800)` (`master-lesson.service.ts:117,168`); `components/learning/lesson-blocks-renderer.tsx:191-197` plain `<img>`, no size, no onError. V; expiry in practice: I | Broken images where the Supabase host is DNS-blocked (Jio-type) or the tab is older than 1 h; text jumps as images load | Serve through our own domain like `lib/images/question-media.ts`; reserve the box; onError note | Unit test: no Supabase host in rendered lesson HTML; a fixture lesson with a dead image | M |
| R26 | Admin MFA runs browser → Supabase (3) | `components/admin/admin-mfa-panel.tsx:71-84` `sb.auth.mfa.*`. V | An admin on a blocking ISP can't pass MFA (the error is at least labelled "network", `lib/auth/mfa-ui.ts:72`) | Server actions, or a Supabase custom domain (owner decision; security) | — | M |
| R27 | No HSTS on production; the security doc says it is set (3) | No `Strict-Transport-Security` in `next.config.ts` headers; **anonymous prod HEAD shows none**; `docs/security/security-architecture.md:98` claims `max-age=63072000; includeSubDomains; preload`. V + R | A first http:// visit on hostile Wi-Fi can be downgraded | Add the header (start without `preload`; preload is hard to undo), or set it at the Cloudflare zone; fix the doc | Offline config pin + the existing anonymous smoke | S |
| R28 | Heavy dynamic routes have no loading UI (2) | `force-dynamic` with no loading.tsx: `practice/page.tsx:19`, `practice/session/page.tsx:22`, `mock-tests/page.tsx:7`, `learn/topics/[topicId]/page.tsx:10`, `mock-tests/[id]`; no nav progress indicator. V | On 3G a tap shows nothing → repeat taps | Skeleton loading.tsx; optional `useLinkStatus` on nav links | ROUTE-JS-BUDGET / server checks + a throttled Playwright check (`scripts/test_brand2.cjs:447` already throttles) | S |
| R29 | Two Auth round trips one after the other per signed-in navigation (2) | Middleware `getSessionState` (`lib/supabase/middleware.ts:65`) + page `getUser` (`access.ts:93`), each up to 5 s. V | Up to ~10 s before the "Connection problem" banner | Forward a verified-user header or use local JWT claims for non-admin pages (auth change, live dispatch) | — | M |
| R30 | Auth submit can be tapped again while pending (2) | `login-form.tsx:129` (aria-busy only, owner decision 4). V | A second action runs with a spent captcha token → confusing captcha error | Guard returns while `isPending` (button stays enabled, per decision 4) | Source pin | S |

## Tier 6 — images, errors, deep links (lower)

| # | Case (cat) | Where · evidence | Fix | Size |
|---|---|---|---|---|
| R31 | A failed **option** image in a mock has no retry (8) | `components/assessment/question-options.tsx:83` `zoom={false}` → `components/questions/question-image.tsx:56` "did not load" only (figures do get "Tap to try again", `:49-53`). V | A small retry control + an image-failure beacon | S |
| R32 | Mock result page: a DB error reads as "Evaluation Not Available" (9, 10) | `services/assessment.service.ts:2026,2030` ignore `error`; `app/(site)/mock-tests/[id]/result/page.tsx:83-86`. V (a hard-deleted mock hiding the result: I) | Throw on a read error → error screen with retry; null only when truly missing | S |
| R33 | API routes leak `err.message` and answer refusals as 500 (9) — FLAG (battles, adaptive) + community | `app/api/battles/join/route.ts:13-14` and every battles route, `community/create-thread`, `community/flag-content`, `assessment/adaptive-step:62,70`; mixed error shapes. V | A shared `apiError(code,status)`; an offline grep gate banning `err.message` in `NextResponse.json` | M |
| R34 | No `app/global-error.tsx` (9) | Missing; root and group layouts don't await, so the risk is low. V | A minimal global-error with its own html/body | S |
| R35 | Exam logo badge has no onError fallback (8) | `components/exams/exam-logo-badge.tsx:17` (size reserved, no layout jump). V | Fall back to the initials tile (`:22`) | S |
| R36 | Certificate check says "Not Found" during an outage (10) — FLAG (LIVE_TESTS off) | `services/live-test-certificate.service.ts` `verifyCertificatePublic` error/catch → NOT_FOUND; `app/(site)/verify/c/[code]/page.tsx:96-101`. V | An `UNAVAILABLE` status | S |
| R37 | Live-test player — FLAG (LIVE_TESTS off; must fix before enabling) | `components/live-test/live-test-player-client.tsx`: failed save only shows "offline", no retry or online listener (`:156-166`); localStorage copy never read back (`:128-130`); device wall-clock timer (`:74-84`); auto-submit ignores errors (`:262-274`); the "sequence protection" comment (`:300`) is not implemented. V | Reuse the mock player's answer-sync and timer | L |

## Not applicable / already fine

- **Cat 5, AI provider outage — not applicable to students.**
  - No student feature calls an AI model.
  - Admin AI flows are copy-paste with strict parsing (`lib/admin/cycle-ai-prompt.ts`, `cycle-ai-parse.ts`). Imports land as unpublished `AI_GENERATED` drafts; BLOCK issues stop draft creation (`services/ai/structured-content-importer.service.ts:420-423`).
  - `services/ai/gemini-provider.service.ts` + `ai-generation-orchestrator.service.ts` are dead code, imported by nothing in app/services/lib/components (only `scripts/test_phase3e*.cjs`, not in CI). If revived, they send the API key in the query string (`:115`), never retry, and keep 300 characters of raw provider text. Proposal: delete or mark dormant (S).
- **Cat 10, notifications — not applicable:** `/notifications` is a static "All caught up" card with no records or links.
- **Service worker / offline page — not applicable:** none; `app/manifest.ts` standalone without a service worker.
- **Browser → Supabase for students: none.** Sign-in, OTP, Google (server-side `signInWithIdToken`), every data read and the e-mail links all go through our domain. A supabase.co DNS block does not stop students signing in; the exceptions are R25 and R26.
- **Handled well (leave alone):**
  - The mock saves on the device first, with backoff and "Saved" only on server confirm (`answer-sync.ts:4-9`).
  - The server deadline (app check + RLS migration 099); submits are idempotent, with UNIQUE results and one in-progress attempt per student (migration 033).
  - Middleware refreshes the session on every request including /api, and a read error is "error", never "signed out" (`lib/auth/session-state.ts`).
  - Question-image route: 10 s timeout, 404 vs 502, no-store on errors (`lib/images/question-media.ts`); `QuestionImage` reserves the box and handles errors.
  - Safe returnTo checks (`lib/auth/safe-redirect.ts`, gates SEC1D / PAGE-AUTH).
  - The CA story page tells 404 apart from "couldn't load".
  - Fonts are self-hosted, and ROUTE-JS-BUDGET + the root-CSS cap limit page weight.
  - Practice answers fail inline; the Razorpay script's onerror clears busy.

---

## Owner decisions needed (nothing is built until you choose)

- **D1. Lanes and order.** Proposal:
  1. **RESIL-MOCK** (R1, R4, R5, R6, R7 copy, R3-S): app code only, offline gates + fixtures. Mock integrity, live now.
  2. **RESIL-SESSION** (R2, R17, R18, R19): auth-adjacent.
  3. **COINS-REDEEM-OFF** (R15-S): one-line 404 while coins are paused; can ride with lane 1.
  4. **ACCESS-UNKNOWN** (R16).
  5. **AUTH-NETWORK** (R21, R23, R24, R30).
  6. **PAY-1 go-live hardening** (R8–R14): added to the PAYMENTS-GO-LIVE checklist as blockers, built in the go-live lane next to CRON-TO-CF.
  7. The rest (R22, R25–R29, R31–R37) as backlog entries.
- **D2. Live dispatch for R2.** R2 changes save-answer / submit / position status codes on a missing session. Is that "auth" under SPEED-RULES-1 (one live dispatch), or offline + green push only?
- **D3. R7 policy.** After the deadline, only tell the student (recommended), or accept offline answers stamped before the deadline (device time can't be trusted)?
- **D4. R3 depth.** App-level repair (S, no DB), or move scoring into one SQL function (M, migration + live gates)?
- **D5. R23.** Keep the success-shaped reset / resend during outages (current anti-enumeration choice), or answer "generic" on transient errors only? Refunding a code try is a DB function change.
- **D6. R24.** OTP rate-limit key: IP only (now), IP + email HMAC, or higher limits?
- **D7. R25 / R26.** Proxy lesson images through our domain, and/or buy a Supabase custom domain (moves admin MFA too)?
- **D8. R27.** HSTS in `next.config.ts` vs the Cloudflare zone; with or without `preload`?
- **D9. Dead AI code.** Delete `gemini-provider` + `orchestrator` (and their phase3e scripts), or keep dormant?
- **D10. Where this report lives.** Copy it into `docs/ops/` + BACKLOG entries on a local branch, or keep it in scratch?
