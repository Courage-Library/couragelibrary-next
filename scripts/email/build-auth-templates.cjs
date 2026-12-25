#!/usr/bin/env node
/**
 * Builds the 5 Supabase auth e-mail templates + the 2 EMAIL-OTP code templates (Brand Band, architect EMAIL RULING option 2 + amendment 2026-10-27):
 * the owner's v5 Brand Band copy and layout, made gate-safe:
 *   - links: the repo's token_hash → /auth/confirm format per type (AUTH-1 T-12), button + plain-text fallback; the two
 *     tiles (https://couragelibrary.in/, https://cnts.couragelibrary.in/) and the support mailto; NO utm_ parameters
 *   - the button: solid #1D4ED8 (no gradient, no shadow); colours = design tokens; a system font stack
 *   - images: ONLY the 3 own-domain files, each with alt + width + height; nothing else remote, no tracking
 * Writes docs/auth/email-templates/<name>.html (the repo copies) and docs/email-assets/SUPABASE_TEMPLATES.md
 * (subject + body per template, what the owner pastes). Deterministic: re-running produces identical files; the gates
 * check that the Markdown bodies equal the HTML files.
 * EMAIL-OTP (owner 24 Dec 2026): <name>-code.html for Confirm signup and Reset Password carry the 6-digit {{ .Token }} in
 * the subject, the preview line and a large code box — and NO link: {{ .TokenHash }} is the same one-time code, so a mail
 * scanner that opens a link would use the code up before the student types it. The link templates stay as the rollback
 * (docs/ops/EMAIL_OTP_STEP0.md §6).
 * Run: node scripts/email/build-auth-templates.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const C = { canvas: '#f7f8fc', surface: '#ffffff', line: '#e6e9f2', fg: '#0b1b4d', muted: '#64708a', brand: '#1d4ed8', danger: '#b91c1c' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const IMG = 'https://couragelibrary.in/email';

const T = [
  {
    file: 'confirm-signup', field: 'Confirm signup', type: 'email', next: '/dashboard', subject: 'Verify your email',
    pre: 'One tap to activate your account. Link valid for 1 hour.', title: 'Welcome to Courage Library',
    intro: 'Verify your email and your account is ready.', button: 'Verify email',
    note: "Link expires in 1 hour. Didn't sign up? You can ignore this email.",
    why: 'this email address was used to sign up for Courage Library',
  },
  {
    file: 'invite', field: 'Invite user', type: 'invite', next: '/auth/update-password', subject: "You've been invited to Courage Library",
    pre: 'Your seat is ready. Accept to set up your account.', title: "You're invited",
    intro: 'Accept to set up your account and start preparing.', button: 'Accept invite',
    note: 'Not expecting this? You can ignore this email.',
    why: 'someone invited this email address to Courage Library',
  },
  {
    file: 'magic-link', field: 'Magic Link', type: 'email', next: '/dashboard', subject: 'Your sign-in link',
    pre: 'Tap to sign in. Works once, valid for 1 hour.', title: 'Sign in to Courage Library',
    intro: '{{ if .Data.full_name }}Welcome back, {{ .Data.full_name }}. {{ end }}This link signs you in once.', button: 'Sign in',
    note: "Link expires in 1 hour. Didn't request it? Your account is safe — ignore this email.",
    why: 'a sign-in link was requested for this email address',
  },
  {
    file: 'change-email', field: 'Change Email Address', type: 'email_change', next: '/dashboard', subject: 'Confirm your new email',
    pre: 'One tap to confirm. Your progress moves with you.', title: 'Confirm email change',
    intro: `Your account email will change from <strong style="color:${C.fg};">{{ .Email }}</strong> to <strong style="color:${C.fg};">{{ .NewEmail }}</strong>. Your progress moves with you.`,
    button: 'Confirm change',
    note: `Link expires in 1 hour. <strong style="color:${C.danger};">Didn't request this?</strong> Don't click — write to support right away.`,
    why: 'an email change was requested for your Courage Library account',
  },
  {
    file: 'reset-password', field: 'Reset Password', type: 'recovery', next: '/auth/update-password', subject: 'Reset your password',
    pre: 'Link valid for 1 hour. Your progress stays safe.', title: 'Choose a new password',
    intro: 'Choose a new password for {{ .Email }}. Your mocks, results and saved mistakes stay exactly as they are.', button: 'Reset password',
    note: "Link expires in 1 hour. Didn't ask for this? Ignore it — your password won't change.",
    why: 'a password reset was requested for this email address',
  },
];

/** EMAIL-OTP code templates (pasted at release, EMAIL_OTP_STEP0.md §6 steps 3 and 5) */
const CODE_SUBJECT = '{{ .Token }} is your Courage Library code';
const CODE_T = [
  {
    file: 'confirm-signup-code', field: 'Confirm signup', subject: CODE_SUBJECT,
    pre: 'Your code is {{ .Token }}. It works for 10 minutes.', title: 'Your Courage Library code',
    intro: 'Enter this code on the sign-up page to finish creating your account.',
    note: "The code works for 10 minutes. Didn't sign up? You can ignore this email.",
    why: 'this email address was used to sign up for Courage Library',
  },
  {
    file: 'reset-password-code', field: 'Reset Password', subject: CODE_SUBJECT,
    pre: 'Your code is {{ .Token }}. It works for 10 minutes.', title: 'Your password reset code',
    intro: 'Enter this code on the reset page to choose a new password for {{ .Email }}. Your mocks, results and saved mistakes stay exactly as they are.',
    note: "The code works for 10 minutes. Didn't ask for this? Ignore it — your password won't change.",
    why: 'a password reset was requested for this email address',
  },
];

function html(t) {
  const url = `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=${t.type}&next=${t.next}`;
  const td = (extra) => `font-family:${FONT};${extra}`;
  return `<!DOCTYPE html>
<!--
  Courage Library — Supabase email template: ${t.file} (Brand Band; EMAIL RULING option 2 + amendment 2026-10-27).
  Generated by scripts/email/build-auth-templates.cjs — edit the generator, not this file. Paste the body from
  docs/email-assets/SUPABASE_TEMPLATES.md into Supabase → Authentication → Emails → Templates → ${t.field}.
  ${t.code ? 'EMAIL-OTP: the 6-digit code ({{ .Token }}), no link (a scanner opening it would use the code up)' : `Links: the /auth/confirm token_hash flow (type=${t.type})`}; images: only the 3 own-domain Brand Band files; no tracking.
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${t.subject}</title>
<style>@media only screen and (max-width:480px){.tile{display:block !important;width:100% !important;}.gap{display:block !important;width:100% !important;height:12px !important;}}</style>
</head>
<body style="margin:0;padding:0;background-color:${C.canvas};font-family:${FONT};color:${C.fg};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.canvas};">${t.pre}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.canvas}" style="background-color:${C.canvas};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
        <tr>
          <td bgcolor="${C.brand}" style="background-color:${C.brand};border-radius:16px 16px 0 0;${td('font-size:20px;line-height:28px;font-weight:bold;color:#ffffff;')}"><img src="${IMG}/banner.png" width="600" height="120" alt="Courage Library" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:16px 16px 0 0;${td('font-size:20px;line-height:28px;font-weight:bold;color:#ffffff;')}"></td>
        </tr>
        <tr>
          <td bgcolor="${C.surface}" style="background-color:${C.surface};border:1px solid ${C.line};border-top:0;border-radius:0 0 16px 16px;padding:32px;${td('')}">
            <h1 style="margin:0;font-size:24px;line-height:30px;font-weight:bold;color:${C.fg};">${t.title}</h1>
            <p style="margin:10px 0 0 0;font-size:16px;line-height:24px;color:${C.fg};">${t.intro}</p>
${t.code ? codeBox() : action(url, t)}            <p style="margin:16px 0 0 0;font-size:14px;line-height:22px;color:${C.muted};">${t.note}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0 0;">
              <tr>
                <td class="tile" width="260" style="width:260px;vertical-align:top;"><a href="https://couragelibrary.in/"><img src="${IMG}/strip-main.png" width="260" height="61" alt="Government Exams — mocks, current affairs and revision" style="display:block;width:100%;max-width:260px;height:auto;border:0;${td(`font-size:13px;line-height:18px;color:${C.brand};`)}"></a></td>
                <td class="gap" width="16" style="width:16px;font-size:0;line-height:0;">&nbsp;</td>
                <td class="tile" width="260" style="width:260px;vertical-align:top;"><a href="https://cnts.couragelibrary.in/"><img src="${IMG}/strip-cnts.png" width="260" height="61" alt="CNTS Talent Search Exam — online, for Classes 5–8" style="display:block;width:100%;max-width:260px;height:auto;border:0;${td(`font-size:13px;line-height:18px;color:${C.brand};`)}"></a></td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:16px 32px 0 32px;${td(`font-size:12px;line-height:18px;color:${C.muted};`)}">You received this because ${t.why}.<br>Questions? <a href="mailto:support@couragelibrary.in" style="color:${C.muted};text-decoration:underline;">support@couragelibrary.in</a> · Sent from no-reply@couragelibrary.in<br>Courage Library · We never ask for your password or OTP.</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`;
}

/** the link templates: the button + the plain-text fallback (both the token_hash /auth/confirm link) */
function action(url, t) {
  return `            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0 0;">
              <tr>
                <td bgcolor="${C.brand}" style="background-color:${C.brand};border-radius:10px;">
                  <a href="${url}" style="display:inline-block;min-height:44px;box-sizing:border-box;padding:13px 28px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:10px;">${t.button}&nbsp;&nbsp;&#8594;</a>
                </td>
              </tr>
            </table>
            <p style="margin:20px 0 0 0;font-size:14px;line-height:22px;color:${C.muted};">If the button doesn't work, copy this link into your browser:<br>
            <a href="${url}" style="color:${C.brand};text-decoration:underline;word-break:break-all;">${url}</a></p>
`;
}

/** EMAIL-OTP: the code, large and spaced, easy to read and to copy (no link) */
function codeBox() {
  return `            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0 0;">
              <tr>
                <td bgcolor="${C.canvas}" style="background-color:${C.canvas};border:1px solid ${C.line};border-radius:12px;padding:14px 24px;font-family:${FONT};font-size:32px;line-height:40px;font-weight:bold;letter-spacing:8px;color:${C.fg};" data-otp-code="">{{ .Token }}</td>
              </tr>
            </table>
`;
}

/** The body the owner pastes: the HTML without the generator comment (Supabase shows it as-is). */
const body = (h) => h.replace(/<!--[\s\S]*?-->\n/, '');

let md = `# Supabase auth e-mail templates — Brand Band (paste these)

Generated by \`scripts/email/build-auth-templates.cjs\` (EMAIL RULING option 2 + the amendment of 2026-10-27). The repo
copies are \`docs/auth/email-templates/*.html\`; the bodies below are the same HTML without the header comment.

**Where:** Supabase → project **couragelibrary-next** → Authentication → Emails → Templates. For each template set the
**Subject** and replace the whole **Body** (Source / HTML view) with the block below, then Save.

**Rules (gated: AUTH-1 T-12, BRAND-2 C-11, BRAND-1 B-05 — one allow-list, \`scripts/lib/email-allowlist.cjs\`):**
links = the token_hash \`/auth/confirm\` link (button + plain-text fallback), the Government Exams tile
(https://couragelibrary.in/), the CNTS tile (https://cnts.couragelibrary.in/) and the support mailto — nothing else, no
\`utm_\`. Images = only https://couragelibrary.in/email/{banner,strip-main,strip-cnts}.png, each with alt text and
width / height. The button is solid #1D4ED8. System fonts. No tracking.

**Before the domain cutover** \`https://couragelibrary.in/email/*.png\` does not serve the images yet: the e-mails then show
the alt text on the blue header / as text links (still readable). DOMAIN-CUTOVER-1 checks the 3 images return
200 image/png after the cutover.
`;
const outDir = path.join(ROOT, 'docs/auth/email-templates');
for (const [i, t] of T.entries()) {
  const h = html(t);
  fs.writeFileSync(path.join(outDir, `${t.file}.html`), h);
  md += `\n---\n\n## ${i + 1}. ${t.field}\n\n**Subject:** \`${t.subject}\`\n\n**Body:**\n\n\`\`\`html\n${body(h)}\`\`\`\n`;
}
md += `\n---\n\n# EMAIL-OTP: the 6-digit code templates (paste at release only)

Paste these **instead of** the Confirm signup / Reset Password link templates above, only in the safe order of
\`docs/ops/EMAIL_OTP_STEP0.md\` §6 (the code screen on production first; Email OTP length 6 and expiry 600 s first). They
carry no link on purpose: \`{{ .TokenHash }}\` is the same one-time code, so a mail scanner opening a link would use it up.
Rollback: paste the link templates above back.
`;
for (const [i, t] of CODE_T.entries()) {
  const h = html({ ...t, code: true });
  fs.writeFileSync(path.join(outDir, `${t.file}.html`), h);
  md += `\n---\n\n## C${i + 1}. ${t.field} (code)\n\n**Subject:** \`${t.subject}\`\n\n**Body:**\n\n\`\`\`html\n${body(h)}\`\`\`\n`;
}
fs.mkdirSync(path.join(ROOT, 'docs/email-assets'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs/email-assets/SUPABASE_TEMPLATES.md'), md);
console.log(`wrote ${T.length} link templates + ${CODE_T.length} code templates + docs/email-assets/SUPABASE_TEMPLATES.md`);
