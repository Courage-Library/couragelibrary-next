# CF-MIGRATE-1 — hosting moves from Vercel to Cloudflare Workers

Status: **TEST ADDRESS LIVE** (`https://courage-library.<account>.workers.dev`, production DB, QA only) — branch
`cf-migrate-1` (local). 2026-12-06. Vercel paused the account (Hobby CPU limit):
`couragelibrary.in`, `www` and `cnts` all answer **402 DEPLOYMENT_DISABLED**. Nothing in DNS, Vercel, Supabase or
Razorpay has been changed. No push to main.

## 0. State at the start
- Migration **160** (MOCK-SAFETY-1) is **applied** (ledger APPLIED; backup `pre-160-mock-safety-2026-12-06T12-15-24-resilient`).
- Last commit live on Vercel: **f6531d4** (= `origin/main`). Its live dispatch 47650304156 was red (SECDEF allow-list +
  master-outline pins — see BACKLOG); push run, deploy-smoke and post-promotion smoke were green.
- Pushed: everything up to f6531d4. Local only: branch `cf-migrate-1` (this work).

## 1. Build (OpenNext Cloudflare adapter 1.20.20, wrangler 4.171.0, Next.js 15.5.29)
`next` resolves to 15.5.29 (the adapter needs ≥ 15.5.29; the package.json range `^15.2.0` is unchanged).

| Area | Finding | Done |
|---|---|---|
| Build | `opennextjs-cloudflare build` passes on Windows (adapter warns: WSL recommended) | — |
| Env files | the adapter **embeds every `.env*` file into the worker bundle** | the build gets only `NEXT_PUBLIC_*` via the process env; CI step refuses any `.env` file; `.dev.vars*` ignored |
| `sharp` (native) | cannot load on Workers → admin logo / home photo / brand image uploads | `lib/images/cf-sharp.ts`: the same calls over the **Images binding**; `loadSharp()` picks it on Workers |
| `fs` at request time | `lib/og/og-card.tsx` read `public/images/logo.png` from disk | on Workers read through the `ASSETS` binding |
| Middleware | `crypto.randomUUID()` at module top level (Workers refuse random values in global scope) | made on first use, once per instance (CATEGORY-CACHE-1 updated, all negative controls kept) |
| ISR / `revalidateTag` | needs storage | KV incremental cache + regional cache, D1 tag cache, Durable Object revalidation queue (`open-next.config.ts`) — KV, not R2 (R2 needs a card) |
| Cron | `vercel.json` `30 20 * * *` | `worker.ts` `scheduled()` → the same route `/api/cron/finalize-attempts` with `Bearer $CRON_SECRET` |
| next/image | Supabase remote patterns | Images binding (`IMAGES`) |
| Placement | — | Smart Placement on |
| `node:crypto` (Razorpay HMAC, timingSafeEqual, sha256) | supported with `nodejs_compat` | `timingSafeEqual` proven by the cron route (200 with the right Bearer); Razorpay HMAC not exercised (payments off on the test address) |
| `pg` direct connection | **not used at runtime**: no app/lib/services file imports `pg` (scripts only); the CA sync-status route only reads env NAMES and falls back to "Supabase (REST API)" | no Hyperdrive; `POSTGRES_URL_NON_POOLING` stays OUT of the worker |
| `EXAM_FINALIZE_ENABLED` | the finalizer is a no-op unless it is `true` | worker var (copy the Vercel value) |
| `NEXT_PUBLIC_SITE_URL` | build-time; the local value is localhost | test build: the workers.dev URL; production build: `https://couragelibrary.in` |
| `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` | payments open live checkout only when `VERCEL_ENV=production`; `/api/health` shows the sha | set as worker **vars** on deploy (`--var`); the test address leaves `VERCEL_ENV` unset → live checkout stays closed there |

Node 24.23 installed locally (wrangler 4.148+ needs ≥ 22); CI (ubuntu) uses Node 22.12. IST-TIME T-2 (its negative control
needed the engine's old "hour 24" bug, which Node 24's ICU no longer has) now runs T-1's checks against the old
formatter on every engine — the engine's own output where it still has the bug, that exact output simulated where not
— and requires exactly the 60 instants 00:00–00:59 IST flagged + the RangeError. Offline list on Node 24: **160/160**.

## 1b. Test address results (2026-12-06, 18:10–19:00 UTC; production DB, QA accounts only)
Resources: KV `NEXT_INC_CACHE_KV`, D1 `courage-library-tag-cache` (APAC), DO queue, Images, Assets. Test secrets:
`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (new). Vars: `VERCEL_GIT_COMMIT_SHA`, `EXAM_FINALIZE_ENABLED=true`.

**Size** (limits page 2026-11-25: 64 MiB on Free and Paid, "no compressed size limit; only the uncompressed bundle
counts"): upload **29,999 KiB uncompressed / 5,586 KiB gzip** (47 % of the limit). Startup 578–618 ms (limit 1 s).

**Cron proof:** expired attempts before **0** (42 attempts, 0 in progress, 21 abandoned). One QA attempt inserted
(qa-student, `ssc-cgl-tier-1-full-mock`, started 75 min earlier, 0 answers) → expired **1** (QA 1, non-QA 0). The Cron
Trigger fired `scheduled()` → `[cron finalize-attempts] finalized=0 abandoned=1 failed=0`, HTTP 200 (0 answers →
the finalizer's "abandon" branch; scoring is covered offline by EXAM-FINALIZE-1). QA row deleted → back to 42 / 0 /
21. A first QA attempt was closed by finalize-on-read (the qa-student dashboard load during the speed run), not by the
cron; it was deleted and the proof repeated. The cron trigger was removed from the test worker after the proof (the
committed config keeps `30 20 * * *` for production). Backup before the writes:
`pre-cf-cron-proof-2026-12-06T18-30-31-resilient` (verified 100 %); TLS check: public roots.

**CPU per request** (`wrangler tail`, warm unless noted; the tail samples under load, so n is small):

| Route | CPU ms (median / max) |
|---|---|
| home `/` (ISR, cached) | 22 / 87 |
| `/exams` (ISR) | 12 / 76 |
| exam hub `/exams/ssc-cgl` | 396 / 552 |
| mock instructions `/mock-tests/<id>` (anon / qa-student) | 132 / 494 · 106 |
| exam take `/mock-tests/<id>/take` | 100 / 230 |
| autosave `POST /api/assessment/save-answer` | 61 / 94 |
| result `/mock-tests/<attempt>/result` | 459 |
| dashboard (qa-student) | 120 / 337 |
| admin `/admin` · other admin pages | 386 · 188–211 |
| lesson `/learn/…` | 268 / 296 |
| current affairs `/current-affairs` | 14 / 409 (miss) |
| cold start (any route) | 200–420 |
| cron `scheduled()` | 411 |

**Free plan does not work:** every dynamic page, the cron and every cold start are 10–55× over the Free limit
(10 ms CPU per request and per Cron Trigger). **Workers Paid ($5/month)** is needed (30 s default CPU; 10 M requests
and 30 M CPU-ms included per month).

**KV writes (ISR):** incremental-cache writes happen when a stale entry is regenerated: 3 routes at 30 s
(≤ 2,880/day each), 9 at 60 s (5 of them per-slug, ≤ 1,440/day per path), 6 at 300 s (≤ 288), sitemap 3600 s, plus
15 `unstable_cache` entries (15 s – 1 h). The ceiling for the fixed paths alone is ≈ 13,000 writes/day; normal
traffic reaches the Free cap of **1,000/day** quickly (once it is hit, cache writes fail and pages render uncached).
Tag revalidation goes to D1 (not KV). Paid: 1 M writes/month included (+$5 per extra million) — enough.

**Speed** (headless Edge, owner's hotspot, median of 5 after one warm-up; TTFB = `responseStart`, full = `load`):

| Page | TTFB | Full load |
|---|---|---|
| home | 873 ms (136–1,808) | 1,208 ms |
| exams | 98 ms | 388 ms |
| exam hub | 1,331 ms | 1,562 ms |
| mock instructions (anon / qa-student) | 771 / 1,016 ms | 1,034 / 1,221 ms |
| exam take (first open / resume) | 277 / 326 ms | 1,926 / 878 ms |
| autosave round-trip | 502 ms (445–579) | — |
| submit | 918 ms | — |
| result | 383 ms | 1,989 ms |
| admin (qa-admin) | 364 ms | 1,256 ms |
| dashboard (qa-student) | 308 ms | 725 ms |
| current affairs · lesson | 657 · 500 ms | 977 · 946 ms |

**No Vercel baseline exists for these pages:** the repo has no stored per-page production timings (smokes record
none; perf gates measure a CI localhost build), and production is 402, so it cannot be re-measured. The only
references: exam hub warm LCP 1.2–1.5 s (UX-IMP-1, local build vs production DB), home LCP 1.32 s (BRAND2 P-06),
lesson TTFB 48–140 ms (LESSON-PERF-B3 A/B, local). Against those, the exam hub is in range, the lesson is slower. The
20 % gate cannot be evaluated strictly — owner decision. Smart Placement needs traffic before it moves the worker
next to the database; re-measure after it settles.

**Home TTFB 873 ms — diagnosis (2026-12-06 19:10–19:20 UTC):** not an ISR miss. `/` is always answered from the
cache (`x-opennext-cache: HIT`, or `STALE` = served from cache while it refreshes in the background); inside the worker
it costs 11 ms CPU / 52 ms wall (median, n=15). The effective refresh is 60 s, not 300 s (`s-maxage=58` on a HIT): the
page's data caches refresh at 60 s and Next takes the lowest — by design, ≤ 1,440 KV writes/day for `/`. The 873 ms was:
(1) the **network path** — from the owner's hotspot the workers.dev host is served from colo **SIN** (Singapore;
`/cdn-cgi/trace`), while 1.1.1.1 is served from MAA (Chennai); a new connection costs ~260 ms TCP + TLS before any
server work, and even the static `/favicon.ico` (never touches the worker) took 0.3–0.8 s; (2) the first series
included the cold start. Re-measured (warm connection, n=10): **home 86 ms**, `/exams` 86 ms. Nothing to fix in the
app. After cutover check `https://couragelibrary.in/cdn-cgi/trace` → `colo=` from India; if it is not an Indian colo,
that routing (plan level) is the remaining lever, not the code.

**Fixed targets (owner, 2026-12-07)** — warm connection, owner's hotspot, median:

| Target | Page | Measured | Result |
|---|---|---|---|
| cached public ≤ 400 ms TTFB | home | 86 ms | PASS |
| | exams | 86 ms | PASS |
| | current affairs | 429 ms | **FAIL** — not cached: it is in the `(site)` group (session-aware shell, PERF-HOME-1), so it renders per request (`no-store`) and `revalidate = 60` never applies |
| dynamic ≤ 1.5 s TTFB | exam hub | 1,049 ms | PASS |
| | mock instructions (anon / qa-student) | 505 / 1,016 ms | PASS |
| | exam take (resume) | 326 ms | PASS |
| | result | 383 ms | PASS |
| | admin | 364 ms | PASS |
| | dashboard · lesson | 308 · 244 ms | PASS |
| autosave ≤ 800 ms | save-answer round-trip | 502 ms (445–579) | PASS |

A first visit on a new connection adds ~0.3–0.8 s on this hotspot (SIN routing), for every page alike.
**Proposed fix for current affairs** (owner decision — it changes the page's shell): move `/current-affairs` (hub only)
into the `(public)` group like `/exams` (PublicShell: no cookie / header reads → ISR, served from cache like home), with
the account part of the header coming client-side as on `/exams`; add it to the PERF-HOME-1 lists and to
`revalidatePublicPages()` (the CA publish / archive routes already call it).

## 2. Values the worker needs (names only — values never in chat, files or logs)
Put with `npx wrangler secret put <NAME>` (prompted, typed by the owner) or from the dashboard (Workers › courage-library
› Settings › Variables and Secrets). Values are in Vercel › Project › Settings › Environment Variables.
- **Secrets:** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (a NEW one is fine), `ZEPTOMAIL_TOKEN`, `RAZORPAY_KEY_SECRET`,
  `RAZORPAY_WEBHOOK_SECRET`, `LIVE_CERTIFICATE_SIGNING_KEY_V1`, `GEMINI_API_KEY`, `CURRENT_AFFAIRS_INGESTION_KEY`,
  `INGESTION_SERVICE_SECRET`. (`POSTGRES_URL_NON_POOLING` is NOT needed — no runtime `pg`.)
  On the test address only `SUPABASE_SERVICE_ROLE_KEY` and a new `CRON_SECRET` are set.
- **Plain vars (copy the Vercel values exactly):** `RAZORPAY_KEY_ID`, `PAYMENTS_ENABLED`, `PRO_ENABLED`,
  `RAZORPAY_LIVE_APPROVED`, `EMAIL_APP_ENABLED`, `AUTH_SIGNUP_ENABLED`, `AUTH_GOOGLE_ENABLED`, `AUTH_CAPTCHA_ENABLED`,
  `AGE_GATE_ENABLED`, `ADMIN_MFA_REQUIRED`, `GEMINI_MODEL_ID`, `EXAM_FINALIZE_ENABLED`; on the production deploy also
  `VERCEL_ENV=production` (and `VERCEL_GIT_COMMIT_SHA`, set by the workflow).
- **Build-time public values (GitHub secrets for the deploy workflow):** `NEXT_PUBLIC_SITE_URL`
  (`https://couragelibrary.in`), `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (exist), **`NEXT_PUBLIC_GOOGLE_CLIENT_ID`,
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (to add)**.

### 2b. Production values as set at the cutover (owner-confirmed 2026-12-07)
Vercel production had only: `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, the five `NEXT_PUBLIC_*`, the 12 flags below
(minus payments) and `EXPO_DEVICE_SALT` / `EXPO_IP_SALT` — never ZeptoMail, Razorpay, Gemini, the certificate key or the
ingestion keys (the app falls back cleanly: email / AI / CA import off, certificates on the built-in key — see BACKLOG
LIVE-CERT-SIGNING-KEY). Worker secrets: `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (new), `EXPO_DEVICE_SALT` /
`EXPO_IP_SALT` (new random — old device / IP hashes no longer link, rate counters restart, an open "scene 8" stamp is
re-shown). Flags = `wrangler.jsonc` `vars`:

| Flag | Value | Evidence |
|---|---|---|
| ADMIN_MFA_REQUIRED | true | DOMAIN_CUTOVER_RUNBOOK P7 (owner enrolled, `=true`); PERMANENT_GATES "on in production" |
| AGE_GATE_ENABLED | true | DOMAIN_CUTOVER_RUNBOOK Q3 / P4 |
| AUTH_CAPTCHA_ENABLED · AUTH_GOOGLE_ENABLED | true | DOMAIN_CUTOVER_RUNBOOK P6 (re-checked on the domain) |
| EXAM_FINALIZE_ENABLED | true | owner; 21 abandoned attempts (only the finalizer writes "abandoned") |
| ONBOARDING · PRACTICE · PROCTOR_LOG · EXPO_FEEDBACK | true | rows by real users: 2 onboarding, 10 practice answers, 10 proctor events, 1 visitor feedback |
| PROFILES · MEMORY_LOCK · SUPPORT_TICKETS | true | present in Vercel (default-off flags exist only to switch on); owner confirmed |
| PAYMENTS_ENABLED · PRO_ENABLED | false | owner: payments were never on in production; they stay off until PAY-1 (not tied to the $5 plan) |

### 2a. Owner checklist — set each value (after Workers Paid is active)
Open PowerShell in the repo folder (`npx wrangler whoami` must show the Courage Library account). For every secret, run
the command, then paste the value from Vercel › Project › Settings › Environment Variables (Production) at the prompt
and press Enter. Nothing is echoed; wrangler answers "Success". Each put creates a new worker version at once.

Secrets (9):
1. `npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY` (replaces the test value)
2. `npx wrangler secret put CRON_SECRET` — a NEW value (≥ 16 characters, e.g. a password manager's 40-char random);
   it replaces the test one, whose only copy has been deleted
3. `npx wrangler secret put ZEPTOMAIL_TOKEN`
4. `npx wrangler secret put RAZORPAY_KEY_SECRET`
5. `npx wrangler secret put RAZORPAY_WEBHOOK_SECRET` (must be the SAME value as in Vercel — the Razorpay webhook signs with it)
6. `npx wrangler secret put LIVE_CERTIFICATE_SIGNING_KEY_V1` (same value — existing certificates verify against it)
7. `npx wrangler secret put GEMINI_API_KEY`
8. `npx wrangler secret put CURRENT_AFFAIRS_INGESTION_KEY`
9. `npx wrangler secret put INGESTION_SERVICE_SECRET`

Check: `npx wrangler secret list` shows the 9 names (values are never shown).

Plain vars (12) — Cloudflare dashboard › Workers & Pages › courage-library › Settings › Variables and Secrets › Add,
type **Text**, value copied exactly from Vercel (`keep_vars: true` keeps them across deploys):
`RAZORPAY_KEY_ID`, `PAYMENTS_ENABLED`, `PRO_ENABLED`, `RAZORPAY_LIVE_APPROVED`, `EMAIL_APP_ENABLED`,
`AUTH_SIGNUP_ENABLED`, `AUTH_GOOGLE_ENABLED`, `AUTH_CAPTCHA_ENABLED`, `AGE_GATE_ENABLED`, `ADMIN_MFA_REQUIRED`,
`GEMINI_MODEL_ID`, `EXAM_FINALIZE_ENABLED`. Do NOT add `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` — the deploy workflow sets
them on every production version (`VERCEL_ENV=production` opens live checkout, so it must only come with a real deploy).

GitHub › repo › Settings › Environments › `cf-deploy` › secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
`NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the three Supabase public values exist already).

## 3. CI API token (owner creates it; GitHub environment `cf-deploy`)
Cloudflare › My Profile › API Tokens › Create custom token, **Account resources: only the Courage Library account**:
- Account › **Workers Scripts › Edit** (version upload, promote, rollback)
- Account › **Workers KV Storage › Edit** (populateCache → KV)
- Account › **D1 › Edit** (populateCache → tag cache)
- Account › **Account Settings › Read** (wrangler resolves the account)

No zone permission: custom domains are attached once at cutover, by hand. GitHub secrets: `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID` (environment `cf-deploy`, branch main only). Workflow: `.github/workflows/cloudflare-deploy.yml`
(RELEASE-1, 2026-12-07: switched on — every push to main; 0 % staged smoke (version override) → promote → post-promotion smoke →
automatic rollback on a post-promotion failure; Vercel deploy-smoke / post-promotion retired; see RELEASE_RUNBOOK). **Pipeline switch note:** `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and
`NEXT_PUBLIC_GOOGLE_CLIENT_ID` are read at runtime (`lib/auth/captcha.ts`, `lib/auth/google-flag.ts`), so the deploy
step must pass them as `--var NAME:value` at deploy time, not only as build env.

## 4. Cutover plan (NOT executed — owner "go")
DNS for `couragelibrary.in` is **already on Cloudflare** (`coen` / `galilea.ns.cloudflare.com`).
Today: apex `A 216.198.79.1` (Vercel), `www CNAME 496a86066a4b32d1.vercel-dns-017.com`, `cnts CNAME
21ca88863ccb92e5.vercel-dns-017.com`; MX (Zoho), TXT (SPF zoho, brevo ×2, google-site-verification).

1. Production worker green on its workers.dev address with every secret / var above; speed gate passed (§6 of the brief).
2. DNS › delete `A couragelibrary.in 216.198.79.1` and `CNAME www → …vercel-dns-017.com`.
3. Workers › courage-library › Settings › Domains & Routes › **Add Custom Domain** `couragelibrary.in` and
   `www.couragelibrary.in` (Cloudflare creates the proxied records + the certificate).
4. Rules › Redirect Rules: `www.couragelibrary.in/*` → `https://couragelibrary.in/${path}` **308**, query kept (Vercel
   did this before).
5. **Leave MX, TXT and `cnts` unchanged.** `cnts.couragelibrary.in` is a separate Vercel project, also paused (402); its
   code is not in this repo → a separate move (owner: which repo?).
6. Supabase Auth: Site URL stays `https://couragelibrary.in`; nothing to change for production. For testing only, add
   `https://courage-library.<account>.workers.dev/**` to the redirect allow-list — remove it after cutover.
7. Razorpay webhook: stays `https://couragelibrary.in/api/webhooks/razorpay` (same host) — only
   `RAZORPAY_WEBHOOK_SECRET` must be the same value in the worker.
8. Switch on `cloudflare-deploy.yml` (`push: main`), retire `deploy-smoke.yml` / `post-promotion-smoke.yml`; disconnect
   the Vercel Git integration.
9. Verify: `/api/health` sha, anonymous smoke, sign-in (owner), a test payment (owner), the next cron run's log.

**Rollback:** re-create the two DNS records from step 2 (values above) and remove the custom domains — only useful once
Vercel serves again. Inside Cloudflare: `wrangler rollback` / Deployments › previous version.

## 5. Cutover result — ACCEPTED by the owner (2026-12-07)

Production runs on Cloudflare Workers (Free plan, temporary): worker version `7e9c1097`, sha `5decff2` (routes committed
after in `437e05e`, no redeploy). `/api/health` → environment production, Supabase reachable; `cdn-cgi/trace` colo SIN,
loc IN.

| DNS name | Before | After |
|---|---|---|
| `couragelibrary.in` | A 216.198.79.1 (Vercel) | Worker custom domain (proxied) |
| `www` | CNAME …vercel-dns-017.com | Worker custom domain; owner Redirect Rule www → apex **308** (tested) |
| `cnts`, MX ×3, TXT ×4 | — | unchanged |

Zone: **Always Use HTTPS on** (owner). Cloudflare managed robots.txt **kept for now** — decide in SEO-1.

- **Smoke:** anonymous home/exams/CGL instructions/pricing (payments-off text) PASS. qa-student and qa-admin confirmed
  age once through `/confirm-age` (owner-approved); qa-student dashboard, Memory Lock, profile settings, Help, new-ticket
  page (not submitted), daily-mock retake (autosave ×5 398–438 ms, submit 869 ms), result PASS; qa-admin `/admin` →
  `/admin/mfa`. Retake deleted; QA state equals the pre-smoke baseline. Public `/u/<username>` not verified (no public
  profile exists) → backlog PROFILE-PUBLIC-SMOKE.
- **30-minute watch** (21:02–21:32 UTC, 882 events): 0 × 1102 / exceededCpu (max CPU ≈ 680 ms on the Free plan), 0 KV or
  D1 write errors; 14 canceled + 6 "Network connection lost" = clients leaving; 185 scanner probes all 404/308. One
  background fault: 44 × 500 on the ISR rebuild of `/404` (`x-prerender-revalidate`), visitors unaffected → backlog
  CF-404-REVALIDATE.
- **Next (after Workers Paid):** CI deploy pipeline → Cloudflare → DISPATCH-160-RED → close MOCK-SAFETY-1.
