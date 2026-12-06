# CF-MIGRATE-1 — hosting moves from Vercel to Cloudflare Workers

Status: **BUILD on branch `cf-migrate-1` (local).** 2026-12-06. Vercel paused the account (Hobby CPU limit):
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
| `node:crypto` (Razorpay HMAC, timingSafeEqual, sha256) | supported with `nodejs_compat` | — (verify on the test address) |
| `pg` direct connection | `services/current-affairs-production-sync.service.ts` (admin CA sync) | **to test**; may need Hyperdrive |
| `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` | payments open live checkout only when `VERCEL_ENV=production`; `/api/health` shows the sha | set as worker **vars** on deploy (`--var`); the test address leaves `VERCEL_ENV` unset → live checkout stays closed there |

**Blocked locally:** wrangler 4.148+ needs **Node ≥ 22** (this machine: 20.19.4). Deploy, `wrangler login`, CPU and speed
measurements wait for Node 22 (owner decision). CI (ubuntu) uses Node 22.12.

## 2. Values the worker needs (names only — values never in chat, files or logs)
Put with `npx wrangler secret put <NAME>` (prompted, typed by the owner) or from the dashboard (Workers › courage-library
› Settings › Variables and Secrets). Values are in Vercel › Project › Settings › Environment Variables.
- **Secrets:** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (a NEW one is fine), `ZEPTOMAIL_TOKEN`, `RAZORPAY_KEY_SECRET`,
  `RAZORPAY_WEBHOOK_SECRET`, `LIVE_CERTIFICATE_SIGNING_KEY_V1`, `GEMINI_API_KEY`, `CURRENT_AFFAIRS_INGESTION_KEY`,
  `INGESTION_SERVICE_SECRET`, `POSTGRES_URL_NON_POOLING` (only if the CA sync stays).
- **Plain vars (copy the Vercel values exactly):** `RAZORPAY_KEY_ID`, `PAYMENTS_ENABLED`, `PRO_ENABLED`,
  `RAZORPAY_LIVE_APPROVED`, `EMAIL_APP_ENABLED`, `AUTH_SIGNUP_ENABLED`, `AUTH_GOOGLE_ENABLED`, `AUTH_CAPTCHA_ENABLED`,
  `AGE_GATE_ENABLED`, `ADMIN_MFA_REQUIRED`, `GEMINI_MODEL_ID`; on the production deploy also `VERCEL_ENV=production`.
- **Build-time public values (GitHub secrets for the deploy workflow):** `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (exist), **`NEXT_PUBLIC_GOOGLE_CLIENT_ID`,
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (to add)**.

## 3. CI API token (owner creates it; GitHub environment `cf-deploy`)
Cloudflare › My Profile › API Tokens › Create custom token, **Account resources: only the Courage Library account**:
- Account › **Workers Scripts › Edit** (version upload, promote, rollback)
- Account › **Workers KV Storage › Edit** (populateCache → KV)
- Account › **D1 › Edit** (populateCache → tag cache)
- Account › **Account Settings › Read** (wrangler resolves the account)

No zone permission: custom domains are attached once at cutover, by hand. GitHub secrets: `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID` (environment `cf-deploy`, branch main only). Workflow: `.github/workflows/cloudflare-deploy.yml`
(manual dispatch only until "go").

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
