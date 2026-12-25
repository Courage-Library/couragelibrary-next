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

## 7. Owner decisions (25 Dec 2026, "Build it as proposed" with three changes)

1. Migration numbers: OTP-ATTEMPT-LIMIT = **186**; ONBOARD-FIX-1 Part B = **187** (profile data) + **188** (deletion). Recorded in
   BACKLOG.md (MIGRATION-NUMBERS); the ONBOARD-FIX-1 session was told.
2. HMAC key = a **new dedicated Worker secret `OTP_COUNTER_HMAC_KEY`**, never derived. The owner sets it; the lane never sees
   or logs it and confirms it **by name only**.
3. **Fail closed**: without the secret, verify and resend refuse with the generic error; the deploy checks the secret by
   name before anything is built.

Also decided:
- the table has no RLS policy and no grant to anon / authenticated;
- the only SECURITY DEFINER function is executable by service_role only;
- the claim purges expired rows (bounded);
- IP caps: 20 checks / 5 resends per minute per IP;
- AUTH-IP-FORWARD goes to the backlog (HIGH, before launch traffic);
- the owner raises the dashboard limits only after this is live.

## 8. Build (25 Dec 2026, `feat/email-otp`, local)

| Piece | What |
|---|---|
| `supabase/migrations/20261225000186_otp_attempt_limit.sql` | `public.otp_attempts` (32-byte key, tries, expires_at): RLS on, no policy, **no privilege for PUBLIC / anon / authenticated / service_role**. `public.fn_otp_attempt(p_key, p_action)`: SECURITY DEFINER, `search_path ''`, EXECUTE service_role only. `reset` / `claim` (ok up to 5, then blocked; first deletes ≤ 20 expired rows of others; an expired row starts again) / `clear`. The end check rolls the migration back if any of that is not so. Rollback: `docs/database/rollback/186_rollback.sql` (chain: none) |
| `lib/auth/otp-attempts.ts` | HMAC-SHA-256 under `OTP_COUNTER_HMAC_KEY` (≥ 32 characters) of `kind \| lower(trim(e-mail))` and of `CF-Connecting-IP`. The counter calls run with the service-role client. Per-IP caps through the Workers bindings `OTP_VERIFY_LIMITER` (20 / 60 s) and `OTP_SEND_LIMITER` (5 / 60 s). Inside the Worker a missing binding refuses; a limiter outage lets the request through (the counter still holds). Outside the Worker (local, CI, fixtures) there is no IP cap |
| `otp-actions.ts` | verify: shape → key (missing = generic) → IP cap ("Too many tries…") → claim (error = generic, blocked = "Too many tries. Send a new code.") → Supabase → correct code = clear. resend: key → security check → IP cap ("Too many attempts…") → Supabase → **the count starts again whenever the answer is "resent"** (never on a refusal), so the count never depends on the address |
| `actions.ts` | sign-up and the reset request start the count right before their success-shaped answer (never before a refusal); validation unchanged |
| `wrangler.jsonc` | `ratelimits`: the two bindings (namespace ids 1861 / 1862) |
| `cloudflare-deploy.yml` | **WORKER-SECRET-CHECK** (blocks), before the build: `wrangler secret list` → PASS / FAIL with the required name only |
| fixture | `signup-code-too-many`, `forgot-code-too-many` |

**Gates**
- New:
  - **OTP-ATTEMPT-LIMIT** (offline, L-1…L-12, 31 negative controls);
  - **OTP-ATTEMPT-186-LIVE** (CI dbfree; 17 checks, every block rolled back, random keys; `--pre` before the apply). On a local throwaway PostgreSQL it ran ALL PASS before and after the apply; the re-run was refused, the rollback round trip left existing data unchanged, and 7 broken variants were caught (5 by the gate on their target check, 2 refused by the migration's own end check).
- Pins updated for the intended change; each is named in the owner report:
  - SECDEF allow-list +1 B-service (`pending_migration` until the apply) and the 10 gates that mirror the allow-list max;
  - SERVICE-ROLE-RPC-GRANTS inventory +1;
  - FORM-VALIDATION-STYLE V-8 and SIGNIN-REDESIGN S-5 fingerprints;
  - EXAM-INTAKE-E2-LIVE own-gate list (186);
  - EMAIL-OTP: the counter is mocked as "allowed", and the two fixed "key missing" log lines are allowed.

**Residual risks (recorded, not fixed here)**
- `verifyOtp({type: "email"})` also accepts a sign-in code that someone requests **directly** from Supabase's API with the
  public key. Going through our app, that code still gets 5 tries per "resent" answer. Each answer needs the security check, and resends are capped at 5 a minute per IP.
- Supabase's own `/verify` limit counts **the caller's address** on direct API calls. Raising it in the dashboard widens that
  path. AUTH-IP-FORWARD removes the trade-off.

## 9. Owner steps: the secret (before "release"; harmless before the deploy, nothing reads it yet)

The value is generated on your PC and goes **straight into Cloudflare**. It is never shown, typed into a chat or saved in a file.

**A. With wrangler (PowerShell, in the repo folder, signed in to Cloudflare):**
```powershell
$b = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) | npx wrangler secret put OTP_COUNTER_HMAC_KEY --name courage-library
```
This adds the secret and deploys the **current** production code with it (nothing reads it yet). Do not run it while a
deploy is staged (a version at 0%).

**B. Or in the Cloudflare dashboard:**
1. Workers & Pages → courage-library → Settings → Variables and Secrets → Add.
2. Type **Secret**, name `OTP_COUNTER_HMAC_KEY`.
3. For the value, run the same line with `| Set-Clipboard` in place of the `npx …` part, paste it, then clear the clipboard.
4. Deploy.

**Then tell the lane "secret set".** The lane runs `node scripts/ci/worker-secret-check.cjs` (PASS / FAIL by name only). Wrangler needs Node ≥ 22.12, so run the check on the machine's default Node, not the shared Node 20; the deploy uses 22.12. **Done 25 Dec 2026:** the owner set it, and the check printed PASS by name. The
deploy runs the same check, so a missing secret stops the release before the build.

**Rotation:** set a new value the same way. Running counts start again (at most 15 minutes of tries lost). Nothing else changes.

## 10. Release order (on "release")

1. CI idle (CI-DB-WAIT).
2. Backup `pre-186-otp-attempt-limit --resilient` (verify 100%) + one TLS check.
3. `--dry-run` → apply 186 → OTP-ATTEMPT-186-LIVE, SECDEF-RATCHET, TYPES1 → ledger.
4. Remove the `pending_migration` marker (one commit).
5. Rebase → offline list + server checks (Node 20).
6. Push → deploy (WORKER-SECRET-CHECK must PASS) → smoke → one live dispatch (DB + auth).
7. Then the EMAIL-OTP owner steps (`EMAIL_OTP_STEP0.md` §6): OTP length 6 / 600 s and the templates, in that order.
8. After it is live: the owner's modest dashboard raise (§5, AUTH-IP-FORWARD).
