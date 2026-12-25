# EMAIL-OTP: Step 0 (read-only report, 24 Dec 2026)

Lane: AUTH-HARDEN-1, EMAIL-OTP (after FORM-VALIDATION-STYLE, same branch line). Owner-approved mockup "SIGNIN-REDESIGN
Part 2". Nothing was changed for this report. One read of Supabase's **public** auth settings (the same endpoint the app
reads, the publishable key, on/off values only), the repo, and public DNS. No sign-up, no e-mail sent, no secrets.

## Owner decisions (24 Dec 2026)

- **"Confirm email" is ON** on the live project couragelibrary-next. The earlier "OFF" screenshot was the old archived
  project, so that note is withdrawn. No sign-up screen change.
- **Decision 1:** the first resend is offered at **60 s**, then every 60 s. No Supabase setting changes.
- **Decision 2:** **no "5 per hour" claim.** A refusal shows the fixed "too many attempts" message. No table, no migration.
- §1 delivery test: the owner is running it (result pending).

## 1. Is "Confirm email" on?

**Yes, on the project the app uses.** `GET /auth/v1/settings` on the project in `NEXT_PUBLIC_SUPABASE_URL` answers
`mailer_autoconfirm = false`, read on 24 Dec 2026. `false` means a new account must confirm its e-mail. That is "Confirm
email" ON. AUTH-READINESS-1 read the same value on 14 Nov.

The owner's dashboard showed it OFF. Possible reasons, for the owner to check:
- the dashboard was on another project, for example the legacy `couragelibrary` project that the tools never touch;
- the switch that was OFF is a different one ("Secure email change", "Confirm phone", …).

If no confirmation e-mail arrives, the more likely cause is **delivery**, not the switch:
- Auth e-mails go through Supabase custom SMTP, ZeptoMail, from `no-reply@` (`docs/auth/EMAIL_TEMPLATES.md`).
- BACKLOG EMAIL-KYC-1 step 1 says the ZeptoMail account KYC / verification is still open.
- Public SPF is now `v=spf1 include:zoho.in ~all`. EMAIL-DNS-FIX-1 is still a proposal.

**Test now, before any build** (owner, about 5 minutes):
1. Sign up on production with a fresh address you own.
2. Watch the inbox and the spam folder for 5 minutes.
3. Check ZeptoMail → Logs for that address. Supabase → Logs → Auth shows the send attempt.

## 2. Sign-up screen while "Confirm email" is ON (today)

What the code does (`app/(site)/auth/actions.ts` signupAction):

| Case | Supabase answer | Screen |
|---|---|---|
| new address | user, **no session**, confirmation e-mail sent | "Check your email. If the address can be used, we've sent a link to continue. …" |
| address already registered | a look-alike user and no e-mail, or `user_already_exists`, which the action treats the same | the **same** screen (anti-enumeration) |
| "Confirm email" OFF (not our setting) | user **with a session** | straight to `/dashboard` |

With the switch ON, the text is true for both cases. It promises nothing to an address that cannot be used. **No change
is needed**, and none was made.

The case to watch: if the switch were really OFF, a new address would go straight to the dashboard. The screen would
then appear **only for existing accounts**, with no e-mail sent. That would mislead those students and tell anyone
whether an address is registered. If the owner confirms it is OFF on the app's project, the UI-only fix is this text,
the same for everyone: "If this e-mail is new, check your inbox for a link. If you already have an account, sign in or
reset your password." It would carry Sign in and Forgot password links. EMAIL-OTP replaces the screen anyway.

## 3. Today's flows

- **Sign-up confirm:**
  - `signUp` with `emailRedirectTo = /auth/confirm?next=/dashboard`.
  - The e-mail (repo template `confirm-signup.html`) links to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup`.
  - `/auth/confirm` calls `verifyOtp({ type, token_hash })`, then `ensureProfile`, then onboarding or the dashboard. It works on any device.
  - The legacy `?code=` (PKCE) link is still accepted.
- **Password reset:**
  - `resetPasswordForEmail` (Turnstile) answers the same for any address.
  - The e-mail links to `/auth/confirm?token_hash=…&type=recovery`, which opens `/auth/update-password`.
  - `updateUser` sets the password, then all sessions are signed out.
- **Codes:** no template shows `{{ .Token }}` today. Every e-mail carries a link only, so **no student has ever seen the
  8-digit code.** That is why the order in §6 is safe.

## 4. Supabase OTP support (installed `@supabase/supabase-js` / `auth-js` 2.109.0)

- `verifyOtp({ email, token, type })`, where `EmailOtpType` is `signup | invite | magiclink | recovery | email_change | email`.
  - Sign-up confirmation by code: `type: "email"`. `"signup"` still works but Supabase marks it deprecated.
  - Password reset by code: `type: "recovery"`. It returns a session, then the existing `/auth/update-password` form runs.
- `resend({ type: "signup", email })` re-sends the sign-up code. It only takes `signup | email_change`. A new **reset**
  code means calling `resetPasswordForEmail` again.
- The link route `/auth/confirm` stays unchanged, so links in e-mails already sent keep working.
- **Anti-enumeration with codes:** for an address that already has a confirmed account, Supabase sends **no** code.
  The code screen must therefore look the same for everyone and always offer "Already have an account? Sign in ·
  Forgot password". Otherwise an existing student waits for a code that never comes.

## 5. Template variables and limits

**Variables** (Supabase → Authentication → Emails → Templates):
- `{{ .Token }}` (the code), `{{ .TokenHash }}`, `{{ .SiteURL }}`, `{{ .RedirectTo }}`, `{{ .ConfirmationURL }}`,
  `{{ .Email }}`, `{{ .Data }}` (user metadata).
- Supabase renders the subject as a template too, so `{{ .Token }} is your Courage Library code` is possible. The
  release test (§6) proves it.

**Limits:** these are Supabase **defaults**, not read from this project. The Management API is not used. The owner reads
the real values under Authentication → Rate Limits and Emails:

| Setting | Default | Meaning for the brief |
|---|---|---|
| Minimum interval per user (e-mail) | **60 s** | A resend after **30 s** is refused (`over_email_send_rate_limit`) unless the owner lowers it to 30 s. **Decision 1.** |
| E-mails sent per hour (custom SMTP) | 30 per hour, **project-wide** | No per-address hourly cap exists. **Decision 2.** |
| Email OTP expiration | **3600 s** (1 h) | The screen says 10 minutes, so the owner sets **600 s** |
| Email OTP length | 6 (the owner says the project has **8**) | 8 → 6 at release |
| Token verifications | 30 per 5 min per IP | Wrong-code tries; the app maps it to "too many attempts" |
| Sign-ups and sign-ins | 30 per 5 min per IP | unchanged |

## 6. Safe order at release (never breaks a sign-up or reset mid-way)

| # | Who | Step | Why it is safe |
|---|---|---|---|
| 0 | owner | §1 test: does the confirmation e-mail arrive today? | finds a delivery problem before anything changes |
| 1 | release | code on main + production, verified. The code screen accepts 6 digits; `/auth/confirm` links unchanged | DEPLOY-BEFORE-ACTIVATE: nothing sends a code yet |
| 2 | owner | Email OTP length 8 → **6**; Email OTP expiration → **600 s**; the per-user interval if Decision 1 = 30 s | e-mails still carry links only, so the length matters to no one yet |
| 3 | owner | paste the new **Reset password** template (code + subject) | reset by code works from step 1; old reset links still work |
| 4 | owner + test | real reset with a fresh inbox: code arrives, subject shows the code, wrong / expired / resend, new password | proves delivery and the code before sign-up depends on it |
| 5 | owner | paste the new **Confirm sign up** template | the code screen is live; old confirmation links still work |
| 6 | owner + test | real end-to-end sign-up with a fresh e-mail: code → dashboard; wrong / expired / resend; the same screen for an already-registered address | the brief's end-to-end test |
| 7 | owner | (only if §1 found it OFF on the app's project) "Confirm email" ON, then step 6 again | it is last because the code screen and templates are ready |

**Rollback:** paste the old link templates back (`docs/auth/email-templates/*.html`). Codes already sent stay valid
until they expire, and the code screen keeps working.

## 7. Owner decisions before the build

1. **Resend timing.** The brief says 30 s, then 60 s, but Supabase refuses any resend within 60 s by default. Either the
   owner lowers "Minimum interval per user" to 30 s, or the screen offers the first resend at 60 s. Recommendation: 60 s
   (no setting change, less mail abuse).
2. **"Max 5 per hour, shown honestly."** Supabase has no per-address hourly cap; its cap is project-wide. Either:
   - (a) show only what is true ("You can ask for a new code every minute") and let a refusal show "Too many requests.
     Try again later."; or
   - (b) the app counts sends per address itself, which needs a small table and a migration (a DB lane, after PAY-1).

   Recommendation: (a).
3. **Is "Confirm email" really OFF?** The app's project says ON (§1). Please re-check which project the dashboard showed,
   and run the §1 test.

## 8. Build (25 Dec 2026, branch `feat/email-otp`, local)

**What students see.** After "Create account" or "Send code" (reset), the same page shows **Enter the code**:
- six boxes, numeric keyboard, paste and one-time-code autofill; six digits check at once;
- the masked address (`st•••••@example.com`) and "The code works for 10 minutes.";
- "Send a new code" at 60 s, then every 60 s, with the security check;
- "Wrong e-mail? Change it" (back to the form with the address filled in), Open Gmail / Open Outlook, the spam tip;
- "Already have an account? Sign in · Forgot password", always (Supabase sends no code to an address that already has an account).

**Errors (style B), under the boxes; every box turns red, also while focused:**
- wrong code: "That code isn't right. Check the e-mail and try again."
- expired: "This code has expired." + Send a new code
- too many: the shared "Too many attempts…"

Supabase answers a wrong and an expired code the same way; the screen calls it "expired" only after 10 minutes.

**How it works (code):**
- `lib/auth/otp.ts`: limits, texts, the mask, the typing rules, the error mapping.
- `app/(site)/auth/otp-actions.ts`: verify and resend.
  - Sign-up verifies `type: "email"`, then `ensureProfile` and the onboarding target.
  - Reset verifies `type: "recovery"` and goes to `/auth/update-password`.
  - Resend: `resend({type:"signup"})` or `resetPasswordForEmail` again, with the Turnstile token. The answer is the same for every address.
- `components/auth/code-screen.tsx` loads lazily (`code-screen-lazy.ts`).

**Untouched:** `actions.ts`, `messages.ts`, `/auth/confirm` and the link templates. Links in e-mails already sent keep working.

**No code or address goes into a URL or a log line.** The address stays in the page's memory only.

**E-mails.** `docs/auth/email-templates/confirm-signup-code.html` and `reset-password-code.html` are generated by `scripts/email/build-auth-templates.cjs`, and their paste copies are in `docs/email-assets/SUPABASE_TEMPLATES.md` (section "EMAIL-OTP").
- Subject: `{{ .Token }} is your Courage Library code`. The preview line also shows the code, and a large code box shows it in the body.
- **No link.** `{{ .TokenHash }}` is the same one-time code, so a mail scanner that opens a link (Outlook Safe Links and others) would use the code up before the student types it.

**§6 at release:** step 3 pastes `reset-password-code.html`, step 5 pastes `confirm-signup-code.html`. Rollback: paste `reset-password.html` / `confirm-signup.html` back.

**Gates:**
- New: EMAIL-OTP (offline, E-1…E-7, 45 negative controls).
- Extended:
  - BRAND-1 B-05: 7 templates; the code ones have no button and no link.
  - The shared e-mail allow-list: `confirmLinks` option.
  - FORM-VALIDATION-STYLE V-1: the code screen is a student form.
  - AUTH-UX-1 A-10: anchor moved 2 spaces.
- Re-pinned: SIGNIN-REDESIGN S-5 (sign-up and reset forms, plus the 4 new files).

**Size** (Node 20, the fixed CI key, main `d748d782` vs the lane):

| Route | Change | Cap |
|---|---|---|
| sign-up | +99 B | raised +0.1 KiB to 121.8 KiB, 84 B left |
| reset | +116 B | raised +0.1 KiB to 117.2 KiB, 78 B left |
| every other route | +21 B | — |

The +21 B is the new lazy chunk's entry in the shared webpack runtime map. Any lazy chunk costs that, and page chunks are not in that map. It puts `/(site)/mock-tests/[id]/result/page` 14 B over its cap (7 B left on main) and leaves `/(site)/current-affairs/[slug]/page` 4 B under. Both are owner decisions (section 9).

## 9. Open for the owner before "release"

1. `/(site)/mock-tests/[id]/result/page` cap 141.5 → 141.6 KiB: measured 144,910 B, 14 B over, all of it the +21 B runtime entry.
2. Pre-approve `/(site)/current-affairs/[slug]/page` 112.0 → 112.1 KiB **only if** the push run shows it over: 4 B left locally, and CI differs by up to 29 B.
3. The e-mail wording of the two code templates (screenshots).
4. Note: Email OTP length 8 → 6 makes a code 100× easier to guess. Supabase limits verify attempts per IP (30 per 5 minutes) and the code lives 10 minutes. This is the owner's decision of 24 Dec, recorded here only.
