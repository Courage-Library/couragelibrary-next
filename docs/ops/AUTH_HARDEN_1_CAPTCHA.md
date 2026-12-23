# AUTH-HARDEN-1-CAPTCHA — Turnstile that never traps a student, a real Google way around, password switches

Status: **RELEASED 23 Dec 2026** — main + prod `9471e06f` (push CI 51337961933, deploy 51337961915: startup 51 ms, 17,863 KiB, smokes 59 + 57 lines, 0 FAIL). Live dispatch 51343770734 (`admin_mfa=true`) **GREEN**: 399 gates PASS, 0 FAIL lines; CAPTCHA-NEGATIVE-LIVE 2/2, QA-SESSION-PROBE 4/4 in all 6 shards (MFA-STEP-RETRY proven), ADMIN-MFA 7/7, MFA-SESSION-BOUND-LIVE and MFA-SIGNOUT-LIVE passed. Open: the owner flips the Supabase password switches (order below) and does the signed-in check.
Release class: **auth**, so one live dispatch after the deploy (SPEED-RULES-1).

## Why (Step 0, 21 Dec 2026)

- **A student device was stuck on "Quick security check / Retry".** Cloudflare's tick box was never hidden, but:
  - it sat below Sign in and below our card;
  - our card appeared after 8 s even while Cloudflare waited for a tick;
  - its Retry called `turnstile.reset()`, which wipes the box.

  A student pressing Retry could loop forever.
- **"Continue with Google" was not a way around.** The Google action still required our Turnstile token. Supabase never verifies one on a Google sign-in, so the token got only a shape check.
- **Cloudflare: "siteverify isn't being called" and "likely human 3.9%".** Every page view started a challenge and refreshed it every 5 minutes, and Google sign-ins carried tokens nobody verified. Crawlers that run JavaScript and abandoned visits count as unsolved.
- **CI robots do not touch the production widget.**
  - The production smokes only download HTML.
  - The browser smokes run on localhost with the flag off.
  - `server-checks` uses Cloudflare's always-pass test key.

## Owner decisions (21 Dec 2026)

1. The widget sits above Sign in.
2. The Google path drops the Turnstile token. The Google ID token and our nonce stay.
3. The check starts on the first touch of the form.
4. "Require current password" stays OFF.
5. Supabase Pro since 16 Dec, so the leaked-password check is available.

## What changed

| Part | Change | Files |
|---|---|---|
| A | Security slot above the submit button. `execution: "execute"` with a start on first focus. The gate is box-aware: no timer and no card while Cloudflare's box is up, and Try again never resets it. The card has "Try again", "Continue with Google instead" (sign-in / sign-up) or "Sign in with Google instead" (forgot-password), and Cloudflare's error code. | `components/auth/turnstile-widget.tsx`, `use-captcha-gate.ts`, `security-check.tsx` (new: the security pieces moved out of the shared `auth-ui.tsx`, so `/auth/update-password` and `/confirm-age` stop loading them — ROUTE-JS-BUDGET), the three forms, `forgot-password/page.tsx`, `types/turnstile.d.ts` |
| B | No Turnstile token on the Google path. The signature keeps an ignored third argument, so pages built before the change still work. | `app/(site)/auth/google-actions.ts`, `components/auth/google-signin-button.tsx` |
| C | New codes: `leaked-password` (Supabase weak-password reason `pwned`) and `reauth-needed` (secure password change, session older than 24 h). Both have fixed texts, slots and action pass-through. | `lib/auth/messages.ts`, `components/auth/auth-errors.ts`, `app/(site)/auth/actions.ts` |
| D | **Offline gate:** `AUTH-HARDEN-1-CAPTCHA`.<br>**Probe:** `CAPTCHA-NEGATIVE-SELFTEST` offline and `CAPTCHA-NEGATIVE-LIVE` live.<br>**Deploy guard:** refuses a Cloudflare test site key.<br>**C-16 allow-list:** the negative probe, under conditions.<br>**C-17:** the new live gate. | `scripts/test_auth_harden1_captcha.cjs`, `scripts/live/test_captcha_negative.cjs`, `.github/workflows/{ci-gates,cloudflare-deploy}.yml`, `scripts/ci/{test_ci_scripts.cjs,live-gate-caps.json}` |
| E | Runbook updated: Workers instead of Vercel, the decisions, the probe, the password switch order. | `docs/auth/TURNSTILE.md`, `docs/testing/PERMANENT_GATES.md` |

**Existing pins moved with the owner-approved change.** Each move is named in the file, and each rule is kept or replaced by a stricter one:

- `test_auth1_2b2.cjs` T-05/06/07/14: the email forms keep every token check; the Google path now asserts the reverse.
- `test_auth_ux1.cjs` A-6/A-10.
- `test_auth_harden1.cjs` H-08.
- `test_signin_redesign1.cjs` S-5: 11 fingerprints re-pinned.

## Supabase switches: the owner flips them, the lane never does

| Order | Switch | When |
|---|---|---|
| 1 | Minimum length 8 + "Letters and digits" | any time |
| 2 | Secure password change ON | any time |
| 3 | Leaked-password protection ON | after this lane is live on production and verified |
| — | Require current password | stays OFF |

Details and checks: `docs/auth/TURNSTILE.md` § Password settings.

## Baseline probe (21 Dec 2026)

Run once from the laptop at **07:07:41 UTC**, after CI dispatch 50741116319 had finished (CI-DB-WAIT), with the public key only:

| Check | Result |
|---|---|
| CN-1 password sign-in, no captcha token | `HTTP 400 captcha_failed` — PASS |
| CN-2 password sign-in, fake captcha token | `HTTP 400 captcha_failed` — PASS |

Supabase enforces CAPTCHA on email sign-in. **Owner check:** CN-2 made Supabase call `siteverify` once with a fake token. In the Turnstile widget's analytics, the "Siteverify requests" / "Invalid tokens" count for 21 Dec, around 07:07 UTC, should have gone up by one (analytics can lag a few minutes).
- If it did, Supabase holds this widget's secret, and the "siteverify isn't being called" warning is only the issued-versus-submitted ratio.
- If it never moves, re-paste the secret from this widget into Supabase.

## Route JS caps (owner, 21 Dec 2026)

The owner's rule: "lazy-load the failure card first, one rebuild, re-measure; then raise only by what is still over, never beyond 120.0 / 121.0 / 116.5 KiB".

| Build | `/auth/login` | `/auth/signup` | `/auth/forgot-password` | `/auth/update-password` | `/confirm-age` |
|---|---|---|---|---|---|
| Old caps | 119.0 | 119.5 | 115.0 | 113.0 | 108.0 |
| Card in the shared `auth-ui.tsx` | 119.4 | 120.1 | 115.6 | 113.1 ✗ | 108.3 ✗ |
| Security pieces in `security-check.tsx` (`0d4a2ede`) | **119.9** | **120.6** | **116.1** | under | under |
| Card lazy-loaded with `next/dynamic` (`f537e6c0`, rejected) | 120.4 | 121.2 | 116.7 | under | under |
| New caps | **120.0** | **121.0** | **116.5** | 113.0 | 108.0 |

- Lazy-loading took the card out of the first JavaScript, but `next/dynamic`'s own runtime (about 0.8 KiB) costs more than the card (0.24 KiB). It is reverted.
- Gate C-05 pins "no `next/dynamic` in the security pieces".
- The shipped code is identical to the `0d4a2ede` build.
- The push run's ROUTE-JS-BUDGET is the next measurement. The login margin is about 100 B, and the random server-action key moves sizes by tens of bytes per build.

**Re-measured 23 Dec after the rebase onto `d53d50e4` (DESIGN-V2-1 P2 in; fixed CI server-action key):**

| Page | Measured | Final cap | Basis |
|---|---|---|---|
| `/auth/login` | 123,214 B (120.3 KiB) | **120.5 KiB** | owner approval 23 Dec (+334 B over the 120.0 ceiling) |
| `/auth/signup` | 123,971 B (121.1 KiB) | **121.1 KiB** | pre-approved +0.1 KiB (+67 B) |
| `/auth/forgot-password` | 119,317 B (116.5 KiB) | **116.6 KiB** | pre-approved +0.1 KiB (+21 B) |

AUTH-UI-SPLIT (backlog, MEDIUM, after PRIVACY-1 / PAY-1 / ONBOARD-1 C) is to lower all three below their pre-P2 caps.

**DESIGN P2 also raises these caps.** Whoever rebases second re-measures and reports.

## C-16 exception (owner-approved, 21 Dec 2026)

Approved exactly as described: the probe only, the made-up `.test` address, a random password, and no QA password, service role, sign-up or reset.

Negative controls in C-16: copies of the probe with any of these must FAIL (5/5 caught):
- a QA password;
- the service role;
- a sign-up call;
- a real address;
- a fixed password.

A mutation that drops the QA-password rule makes C-16 fail.

## Parked (until 23 Dec 2026 — released, see Status)

- Screenshots 1–4 are with the architect (sent by the owner).
- The push waits its queue turn and the owner's "release", then one live dispatch.
- No offline list runs while parked. Before the push: rebase on the newest main, then the full offline list and server-checks.
