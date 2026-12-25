# ONBOARD-FIX-1 — Step 0 (read-only), 25 Dec 2026

Lane: ONBOARD-FIX-1, branch `feat/onboard-fix-1` from main 9727abda. Source of truth: settings mockup v4
(artifact 24zCnfm7N8xaFBXXBNmu1h). Nothing built, nothing written to the database. Production was read once,
read-only, after CI-DB-WAIT.

## 1. Root cause: double header / footer, inconsistent shell

- `app/(site)/layout.tsx` renders `AppShell`, which picks its frame from the **request path**
  (`isSettingsFocus(pathname)`). In the App Router a layout shared by two routes is **not re-rendered on client
  navigation**, so the frame is fixed by the first page of the visit.
- Phase C added `app/(site)/settings/layout.tsx` and `app/(site)/profile/layout.tsx` → `SettingsChrome`, which draws
  its own top bar (logo + lion avatar), `<main>` and footer.
- **Direct load of /settings or /profile:** AppShell takes the settings-focus branch (no student shell), so
  SettingsChrome's bar is the only one. Looks right.
- **Client navigation dashboard → /settings:** AppShell keeps the StudentShell (sidebar, top bar with the initials
  avatar "JM", footer), and SettingsChrome adds a second bar + footer inside it: two logos, two avatars, two footers.
- **Client navigation /settings → dashboard:** AppShell stays in settings-focus mode, so the dashboard shows without
  its sidebar.
- **Fix:** drop the settings-focus branch and SettingsChrome. Profile and the Settings page render inside the normal
  StudentShell like every other student page. The shell avatar becomes the student's animal (it is
  `initials(account.name)` today, `components/nav/student-shell.tsx:149`).

## 2. Settings as a popup (desktop) / full screen (phone), every URL still works

Plan (App Router intercepting + parallel routes):

| Piece | File | Does |
|---|---|---|
| Real page | `app/(site)/settings/[[...section]]/page.tsx` (ONE catch-all) | direct load, refresh, a shared link: the Settings window as a full page inside the shell |
| Popup | `app/(site)/@modal/(.)settings/[[...section]]/page.tsx` | a click from any page opens the same window as a dialog over that page |
| Slot | `app/(site)/@modal/default.tsx` + `@modal/[...catchAll]/page.tsx` → `null` | no popup on other pages; leaving Settings clears the slot |

- **One window component**, used by both: categories left, pane right (desktop); list → pane (phone, full screen).
- **Close / Esc / scrim:** `router.back()` when the popup was opened in-app (the page underneath comes back);
  on the full page (direct load) close goes to the previous page, else `/dashboard`.
- **History:** switching category inside the popup uses `replace` on desktop (one Back closes Settings), `push` on phone
  (Back returns to the list). Every category has a real URL (`/settings/account`, `/settings/privacy`, …).
- **Old URLs:** `/settings`, the 6 category URLs and the 5 Phase C sub-pages (`/settings/exams`, `study-plan`,
  `username`, `about`, `avatar`) plus `/settings/profile` are all served by the catch-all. Sub-pages open their category
  with the matching popup (`/settings/exams` → Preparation + Add exam; `/settings/username` → Account + Courage ID).
  Unknown section → 404. `SETTINGS_EXAMS_HREF` and the onboarding links keep working.
- **Kept as their own pages** (security flow, PRIVACY-1): `/settings/account/delete` and `/settings/account/delete/confirm`.
  Static segments win over the catch-all, so they are unchanged.
- **Touches security gates (needs your OK):** PAGE-AUTH and the signed-in route list see page files, not URLs. The URLs
  in `lib/auth/signed-in-routes.ts` stay exactly the same (fingerprint unchanged); the PAGE-AUTH file mapping must be
  re-pointed from 13 files to the one catch-all.
- **Risk to prove locally:** parallel + intercepting routes on the OpenNext Cloudflare worker (worker-probe compares
  the built worker with `next start`).

## 3. PRIVACY-1 deletion path today (181 / 185, switches OFF)

- `ACCOUNT_DELETION_ENABLED` is `"false"` (wrangler.jsonc). Off → Settings shows the e-mail request link (mailto).
  **Not changed by this lane.**
- When on: "What happens" + one tick (`/settings/account/delete`) → **fresh sign-in** (`/settings/account/delete/confirm`;
  the database refuses a sign-in older than 10 minutes) → `fn_request_account_deletion` → signed out everywhere →
  `/account/deleted?until=…`.
- **Cool-off exists: 7 days** (`interval '7 days'` in 181, `UNDO_DAYS = 7`). A sign-in in that window does **not**
  cancel by itself: every page sends the account to `/account/restore`, where one explicit "Restore my account" tap
  cancels. After the window, the erase job (`/api/cron/account-erase` → `fn_erase_next_account`) deletes the account.
- **Part B for 15 days:** `fn_request_account_deletion` with `interval '15 days'` (same function, same checks),
  `UNDO_DAYS = 15`, pending / restore copy, the Privacy Policy text (to you before release). Re-pins in
  PRIVACY-181-LIVE (function md5) — a security gate, so it stops for you.
- **Deviations from v4 I recommend:**
  - keep the fresh sign-in between "Are you sure?" and the request (v4 has none; removing it weakens a security control);
  - "Sign in before then to cancel" → "Sign in and tap Restore before then" (today's explicit restore, never a silent cancel).
- **Part A** builds the 4-question survey + "Are you sure?" + tick. With the switch OFF the final button stays today's
  e-mail request; the answers are **not stored** until Part B; the 15-day text shows only when Part B is live.

## 4. Password change in a popup

- Today the only password change is the reset link (`/auth/forgot-password` → e-mail link → `/auth/update-password`,
  `updateUser({ password })`, all sessions signed out).
- In-app change with "Secure password change" ON needs `supabase.auth.reauthenticate()` → Supabase's **Reauthentication**
  e-mail (a `{{ .Token }}` code) → `updateUser({ password, nonce })`. That template is not designed or set
  (`docs/auth/EMAIL_TEMPLATES.md`: "the app does not use it yet"); it belongs with EMAIL-OTP / the e-mail palette.
  Owner decision 4 ("Require current password" OFF) assumed there is no in-app change screen.
- Codes in this project are **8 digits** (EMAIL-OTP Step 0), not 6 as in v4.
- **Google-only accounts** (no e-mail identity): the row reads "Set password"; the same reauthenticate → updateUser path
  adds a password. Read from `user.identities`; no auth.* writes.
- **Part A:** Password row shows **"soon"** (blocked on EMAIL-OTP + the Reauthentication template). Interim: the popup can
  keep today's "Reset by e-mail link" — your call.

## 5. Part B data plan

Production facts (read-only, 25 Dec): `user_profiles` has **own-row policies only** (read / update / insert own row);
no team read policy, no view reads it; staff see `full_name` only through `fn_team_overview`. Students already hold
SELECT / INSERT / UPDATE on `phone` and `full_name`. `phone` exists (text, no check), set on 0 of 41 rows; no function
reads it. `user_onboarding.daily_minutes` is fixed to 15 / 30 / 60 / 90 / 120.

- **Phone (no new table needed):** `CHECK (phone IS NULL OR phone ~ '^\+91[6-9][0-9]{9}$')`; stored `+91XXXXXXXXXX`.
  "Not verified" is shown for every saved number (no verification exists yet; no column until the WhatsApp lane).
  Never in the public profile, leaderboards, views or any function — a wide gate pins it.
- **Display name: Part A, no migration** (grant exists). v4's hint "shown only to you unless your profile is public" is
  wrong for us (public profile = Courage ID + month only) → "Not shown to other students."
- **Study time:** `daily_minutes` CHECK 10–600 in 5-minute steps; `fn_save_study_plan` (same signature) accepts the same.
  ONBOARD-1-C-LIVE C-3 / C-5 re-pinned (45 becomes valid).
- **Deletion survey:** table `account_deletion_survey` — no user id, no free text: 4 fixed-code columns (nullable for
  Skip) + `created_on date`. Written only inside `fn_request_account_deletion` (new optional `p_survey jsonb`, validated
  codes) so there is exactly one row per real request and no new client entrypoint. No client SELECT. **Retention:
  12 months**, then the erase job deletes the rows.
- **Migrations:** **187** (profile: phone check, study time, Post-graduate) and **188** (deletion: 15 days + survey),
  separate rollbacks. (Renumbered 25 Dec 2026, owner, relayed by the EMAIL-OTP lane: OTP-ATTEMPT-LIMIT takes 186; this
  report first said 186 + 187.) 188 waits for your Privacy Policy text. Each: backup → TLS → `--pre` incl. GATE-SEARCH-WIDE → dry run → "go DB".
- **Gates:** PHONE-CHECK (format, +92 / 5 digits / 0-start refused), PHONE-NO-READERS (no function / view / policy /
  public payload reads `phone`), STUDY-TIME bounds (5, 605, 12 refused; 10, 600 accepted), DEL-15 (until = now + 15 d,
  fresh sign-in still required), SURVEY (no user column, codes only, no client SELECT, one row per request), SECDEF
  allow-list for the changed signature; negative controls for each.

## 6. Size

- **Routes:** 245 today (pin 245). −13 settings pages, +1 catch-all, +2 popup slot routes → **≈ 235**.
  route-entries about −180 KiB, manifests about −30 KiB; new dialogs about +20–40 KiB server-chunks. The ratchet will
  ask to lower the pins (done in the same change).
- **Per-page JS:** the Settings window loads only on Settings URLs / when opened; the slot default is `null`. The shell
  menu change is small (<2 KiB layout). `/settings/profile` has the only settings cap today (120,832 B); the catch-all
  replaces it (new cap recorded).
- **One avatar everywhere** needs the student's `avatar_choice` + Courage ID + display name in the shell: one own-row
  read per signed-in page, streamed (the shell never waits; a neutral placeholder until it arrives).

## Decisions needed before Part A

1. The route plan in §2 (one catch-all + popup slot; PAGE-AUTH file mapping re-pointed, URLs unchanged).
2. Password row: "soon", or "soon" + today's reset-link inside the popup.
3. Delete flow: keep the fresh sign-in step and the explicit Restore tap (§3).
4. Part B shape (§5): 187 + 188 (renumbered from 186 + 187), phone as a CHECK on the existing column, survey via `fn_request_account_deletion`,
   12-month retention.
