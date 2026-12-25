# OTP-ATTEMPT-LIMIT — Step 0 (read-only), 25 Dec 2026

Lane: EMAIL-OTP (`feat/email-otp`), release on HOLD until this is built. Owner brief, 25 Dec 2026: at most 5 wrong codes
per code and e-mail, then "Too many tries. Send a new code." (the same for every address); a per-real-IP cap on verify and
resend; nothing raw (e-mail, IP) stored or logged.

## 1. Which IP Supabase sees

| Call | Where it runs | Key | Address Supabase counts |
|---|---|---|---|
| verify (code screen) | server action, `otp-actions.ts` | publishable / anon (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, else `…_ANON_KEY`) | the Worker's |
| resend, sign-up, reset request | server actions (`otp-actions.ts`, `actions.ts`) | same | the Worker's |
| password sign-in | server action `actions.ts` | same | the Worker's |

- No call sends `Sb-Forwarded-For`, so Supabase counts every student against the Worker's outgoing address. The Supabase API
  sits behind Cloudflare, and a Worker's sub-request to another Cloudflare-fronted host arrives from Cloudflare's Workers
  address, not the student's. Expected: one address (or a handful) for all students.
- **Owner check (read-only):** Supabase → Logs → Auth, any recent production sign-in or sign-up: the remote address column
  should show a Cloudflare address, not your own.
- Forwarding the real address (`Sb-Forwarded-For`) works **only with a secret key** (`sb_secret_…`). Publishable, anon and
  the legacy service_role key are not accepted, and the dashboard switch "Enable IP address forwarding" (Authentication →
  Rate Limits) must be on. The app has no secret key today.

Source: supabase.com/docs/guides/auth/rate-limits and …/rate-limits/ip-forwarding (read 25 Dec 2026).

## 2. Supabase limits (documented defaults; the real values are in Authentication → Rate Limits, owner)

| Bucket (per IP) | Default | Our calls in it |
|---|---|---|
| `/verify` token verifications | 30 per 5 min | every code check |
| `/signup`, `/otp`, `/recover`, `/resend` | 30 per 5 min | sign-up, reset request, resend |
| `/token` (password, refresh) | 150 per 5 min | password sign-in, session refresh |
| e-mail per user | 1 per 60 s | every code e-mail |

Supabase has **no per-code or per-address limit on wrong codes**. So today:
- **brute force:** an attacker's guesses are limited only by the bucket that all students share (30 per 5 min);
- **lockout:** 31 code checks in 5 minutes by anyone (attacker or a busy hour) answer "too many attempts" to every student.

## 3. Options (in-repo only)

| | Per code / e-mail: 5 wrong (exact, 10 min) | Per real IP (abuse cap) |
|---|---|---|
| **A. Workers Rate Limiting binding** (`ratelimits` in `wrangler.jsonc`) | No. The window is 10 s or 60 s only and counts are kept per Cloudflare location (approximate), so "5 per code, then send a new code" cannot be expressed | **Yes.** Key = hash(`CF-Connecting-IP`), nothing stored, no DB, a few ms |
| **B. Small Supabase counter** (table + 2 functions, migration 186) | **Yes.** An atomic count per hashed key, rows gone after 15 min | Possible, but it writes a row per IP: B for IP adds DB writes the binding avoids |
| C. Cloudflare D1 / Durable Object | Yes, but it adds a new Cloudflare resource with no backup or migration runbook, and a Durable Object needs a custom OpenNext worker entry | — |

## 4. Recommended design: B for codes, A for IPs

**Code counter (B):**
- Key = HMAC-SHA-256(server key, `kind | lower(e-mail)`). Only the 32-byte hash reaches the DB; no e-mail, no IP.
- Sending a code (sign-up, reset request, resend) resets the count.
- Every check first **claims** a try atomically (`count + 1`, refused above 5), then calls Supabase. A correct code deletes the
  row. Parallel guesses cannot slip past 5.
- After 5 wrong tries: "Too many tries. Send a new code." The answer is the same for an address with or without an
  account, because the count does not look at accounts.
- Rows carry `expires_at` = last send + 15 min. Each call deletes a few expired rows. Never logged.
- Functions are SECURITY DEFINER, callable by service_role only. This touches the SECDEF allow-list pins and
  SERVICE-ROLE-RPC-GRANTS in the same change.
- HMAC key: derive it from the existing server key with a fixed label (no new secret; a key rotation only resets counts).
  The alternative is a new Worker secret the owner sets before the deploy.

**IP cap (A):**
- Two bindings keyed on a hash of `CF-Connecting-IP` (Cloudflare sets it and a student cannot forge it):
  - verify: **20 per 60 s**;
  - resend: **5 per 60 s**.
- Indian mobile networks put many students behind one address (CGNAT), so the cap stays generous. The code counter does
  the real work.
- Over the cap: the same "Too many tries…" text.
- Missing binding (local builds, CI, fixtures) = no IP cap; the gate pins that `wrangler.jsonc` declares both.

**What still needs the owner afterwards (dashboard, not this lane):**
- With the app's own limits in place, the shared Supabase bucket is now only a lockout risk. Raise `/verify` and
  `/signup…/resend` per-IP limits in Authentication → Rate Limits to launch size.
- Long-term: secret key + `Sb-Forwarded-For` (see §5).

## 5. Sign-in has the same shared-IP issue → backlog, not this lane

Password sign-in, sign-up and the reset request also reach Supabase from the Worker:
- all students share the `/token` bucket (150 per 5 min) and the `/signup…/recover` bucket (30 per 5 min);
- per-attacker password guessing is limited only by Turnstile (AUTH-HARDEN-1-CAPTCHA).

Backlog entry **AUTH-IP-FORWARD** (HIGH, before launch traffic):
- a secret key used only for Auth calls, never for `.from()` / `.rpc()` / Storage;
- `Sb-Forwarded-For` from `CF-Connecting-IP`;
- the owner's dashboard switch;
- covers sign-in, sign-up, reset, verify and refresh.

## 6. Build plan once approved

1. Migration 186:
   - `private.otp_attempts`;
   - `otp_attempt_claim(key)` and `otp_attempt_reset(key)`;
   - grants and allow-list pins.
2. Code changes:
   - `lib/auth/otp-attempts.ts`: key hashing, claim and reset, IP cap;
   - wire into `otp-actions.ts` and the two send actions in `actions.ts`;
   - new error code `too-many-tries` and its text;
   - `wrangler.jsonc` `ratelimits`.
3. Gates:
   - EMAIL-OTP: new E-8 with negative controls (no raw e-mail/IP in a call or log, claim before verify, reset on send, same answer for every address, the cap's fail-open only without the binding);
   - a live gate for migration 186, run locally first;
   - SECDEF and SERVICE-ROLE pins.
4. DB, under the runbook: backup (resilient) + TLS check → dry-run → apply → verify → ledger. At release the order is
   migration → deploy. Nothing reads the table before the deploy.
5. Checks and approval:
   - offline list and server checks;
   - fixture screenshots of "Too many tries";
   - wait for "release" (one live dispatch: DB + auth).
