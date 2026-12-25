# Supabase email templates (AUTH-1 2b-2)

These are the branded templates for the Supabase auth emails of project **couragelibrary-next**.

- **Sender:** `no-reply@couragelibrary.in`, via the ZeptoMail SMTP the owner has already configured. Do not change the SMTP settings.
- **Design:** the owner's **Brand Band** (EMAIL RULING option 2 + amendment 2026-10-27): 600px max, system fonts only, the banner image on a blue #1D4ED8 header bar (alt text "Courage Library" shows when images are off), white card on the light page colour, one solid #1D4ED8 button (≥ 44px, white text) with a plain-text link under it, two tiles (Government Exams, CNTS), a hidden preheader and a short "You received this because…" footer with the support mailto. Colours are the design tokens; inline CSS only. **Generated** by `scripts/email/build-auth-templates.cjs`; the paste-ready subjects + bodies are in `docs/email-assets/SUPABASE_TEMPLATES.md`.
- **Allow-list (exact, gated by AUTH-1 T-12, BRAND-2 C-11 and BRAND-1 B-05 via `scripts/lib/email-allowlist.cjs`):** images only https://couragelibrary.in/email/{banner,strip-main,strip-cnts}.png (alt + width/height); links only the `/auth/confirm` link (twice), https://couragelibrary.in/, https://cnts.couragelibrary.in/ and mailto:support@couragelibrary.in. No `utm_`, no tracking pixels, no other remote resource.
- **Plain-text friendly:** each email also shows the link as text.

## Link format

Every link uses our existing cross-device `/auth/confirm` route (decision #60), never `{{ .ConfirmationURL }}`:

```
{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>&next=<path>
```

The route (`app/auth/confirm/route.ts`) works like this:
- It accepts the types `signup`, `email`, `recovery`, `email_change` and `invite`, and calls `verifyOtp({ type, token_hash })`.
- It rejects a token hash longer than 512 characters.
- `next` goes through the safe-redirect sanitiser (#20).
- `recovery` always lands on `/auth/update-password`.
- Any failure goes to `/auth/login?m=link-expired`.

| File | Supabase field (Authentication → Emails → Templates) | Subject | `type` | `next` |
|---|---|---|---|---|
| `email-templates/confirm-signup.html` | **Confirm signup** | Verify your email | `email` | `/dashboard` |
| `email-templates/invite.html` | **Invite user** | You've been invited to Courage Library | `invite` | `/auth/update-password` (the invited user then chooses a password) |
| `email-templates/magic-link.html` | **Magic Link** | Your sign-in link | `email` | `/dashboard` |
| `email-templates/change-email.html` | **Change Email Address** | Confirm your new email | `email_change` | `/dashboard` |
| `email-templates/reset-password.html` | **Reset Password** | Reset your password | `recovery` | `/auth/update-password` |

**Why `type=email` for sign-up and magic link:** Supabase recommends `email` for token-hash verification of both. The route also still accepts `signup`.

**EMAIL-OTP code templates (owner 24 Dec 2026)** — pasted at release **instead of** the two link templates above, only in
the safe order of `docs/ops/EMAIL_OTP_STEP0.md` §6 (code screen on production first; Email OTP length 6 and expiry 600 s
first). The student types the 6-digit code on the same page (sign-up or reset). No link on purpose: `{{ .TokenHash }}` is
the same one-time code, so a mail scanner that opens a link would use it up. Rollback: paste the link templates back.

| File | Supabase field | Subject |
|---|---|---|
| `email-templates/confirm-signup-code.html` | **Confirm signup** | `{{ .Token }} is your Courage Library code` |
| `email-templates/reset-password-code.html` | **Reset Password** | `{{ .Token }} is your Courage Library code` |

**Not covered here:** the **Reauthentication** template, which sends a code (`{{ .Token }}`), not a link. The app does not use it yet.

## Owner steps

1. **Check the site URL.** In Supabase → Authentication → URL Configuration, **Site URL** must be the production origin (`https://…`), because every link starts with `{{ .SiteURL }}`.
2. **Paste the templates.** In Supabase → Authentication → Emails → Templates, for each row above:
   - set the **Subject**;
   - paste the whole file into **Message body** (source view);
   - press **Save**.
3. **Test** with your own account:
   - "Forgot password?" on `/auth/login`: the email arrives from `no-reply@couragelibrary.in`;
   - the button opens `/auth/confirm…` and then lands on `/auth/update-password`;
   - the link also works when opened on a different device.
4. **Leave alone:** the SMTP settings and the sender.

**Gate:** `scripts/test_auth1_2b2.cjs` checks each template:
- it contains `{{ .TokenHash }}` and points to `/auth/confirm`;
- its `type` is accepted by the route;
- it has no `http://` links, no `<img>` and no `{{ .ConfirmationURL }}`.
