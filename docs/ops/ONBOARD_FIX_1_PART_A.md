# ONBOARD-FIX-1 Part A — report (UI only)

Status: **RELEASED 25 Dec 2026 — main = prod = `6b6be1dc`; full dispatch 51747730815 green on attempt 1.** Open: the
owner's signed-in check of Settings and Profile (desktop + phone). Branch `feat/onboard-fix-1` in `E:/cl-onboard-1`.

Design source: settings mockup v4 (artifact 24zCnfm7N8xaFBXXBNmu1h). Decisions: owner, 25 Dec 2026 (Step 0 approved).

## What changed

- **One shell.** `/settings/*` and `/profile` render inside the app shell like every other page. The v3 "settings focus"
  frame is gone (`AppShell` picked it from the first request path, and a layout does not re-render on client
  navigation). One header, one footer, one avatar.
- **One avatar:** the student's Courage animal, in the top bar and in the menu header. It is streamed from the student's
  own row, with a neutral circle while it loads. It never shows the real name's initials.
- **Avatar menu:**
  - The header shows avatar + name + @Courage ID and links to Profile.
  - Then Profile, Settings and Help with icons, and Sign out (unchanged).
  - The language switch left the menu. It is now in Settings › Preparation.
- **Routes** (decision 1):
  - One page `app/(site)/settings/[[...section]]` serves every `/settings/*` URL.
  - A click from another page opens the same window as a popup: `app/(site)/@modal/(.)settings` and
    `…/(.)settings/[section]`, only those two, so the delete screens can never open as a popup.
  - The old sub-page URLs deep-link to their category + popup:
    - `/settings/exams` → Add an exam
    - `/settings/study-plan` → Study time
    - `/settings/username` → Courage ID
    - `/settings/about` → Personal details
    - `/settings/avatar` → Profile with Edit profile open
  - **`lib/auth/signed-in-routes.ts` is byte-identical**, and the middleware is unchanged.
- **Settings window:**
  - Six categories with icons. Every row has an icon, and every edit opens a popup (a bottom sheet on phones).
  - Desktop: switching category replaces the URL, so one Back closes Settings.
  - Phone: switching category pushes the URL, so Back returns to the list.
  - Esc, the cross or a tap outside closes it. Esc closes only the top popup.
- **Account:**
  - Courage ID → popup.
  - E-mail locked (Primary), plus "Add another e-mail · soon" and "Phone · soon".
  - Password row → popup with "soon" + the existing reset-by-e-mail link (decision 2).
  - Sign-in method row removed.
  - Devices: "This device", "See every device · soon", and "Sign out of all devices" behind a confirm popup (the
    existing `logoutAction`, unchanged).
- **Danger zone:**
  - Deletion off: Delete → 4 survey questions (Skip / Previous) → "Are you sure?" with a required tick. The final button
    keeps today's behaviour (the e-mail request). Answers are not stored (that is Part B, migration 188).
  - Deletion on: PRIVACY-1's block is shown unchanged.
- **Preparation:**
  - Exam logos (EXAM-LOGO-1, initials fallback).
  - ⋯ menu with Make main / Remove; the only exam cannot be removed.
  - "Add an exam · N more allowed" opens a search popup.
  - Study time: presets 30 / 60 / 90 / 120; "own time" shows "soon" until migration 187.
  - Exam dates: Month + Day selects, no native date picker.
  - Language: a popup with a dropdown.
- **Privacy:** the two switches, plus Qualification + state as a private "Personal details" popup.
- **Plan & billing, Notifications, Help:** icons only.
- **Profile:**
  - Hero with avatar, @Courage ID, "Name · Joined", exams and Main.
  - Pencil button (aria-label "Edit profile") → popup with avatar (10 animals + initials) and display name, hint "Not
    shown to other students.". It saves the student's own `full_name` (an existing grant) and never navigates away.
  - The streak (real data) and a "more coming" box.
- **Copy:** "Courage ID" everywhere a student reads "username" (Settings, Profile, the menu, `USERNAME_COPY`).
- **Not changed:**
  - Deletion switches (OFF), auth rows, Supabase / Cloudflare settings, the public profile (Courage ID + month only),
    payment flags, the PRIVACY-1 delete pages, migrations.
  - Checked by OF-12 against `9727abda`.

## Gates

| Gate | Result |
|---|---|
| ONBOARD-FIX-1 (new: OF-01…OF-13) | 13/13; self-test 29/29 negative controls |
| CI offline list, Node 20.19.4 (`node scripts/ci/run-offline-local.cjs`, on `18539834`) | **256/256** |
| Gates rerun after the class-only commit `72344840` | all green (list below) |
| Server checks, 4 modes (fresh production build, fixed CI key, blackhole preload) | all PASS: SC-BUILD, SHARP-TRACE, STABLE-KEY-BUILD, FAKE-SUPABASE-FENCE-BUILD, mode 1 (2B2 / 2B1 / PAGE-AUTH / BRAND2 15/15 / OG-IMAGE), mode 2 (2B2 / 2B1 ON), RESILIENCE-REFUSE, RESILIENCE-HANG; log scan 0 findings |
| ROUTE-JS-BUDGET | css:/layout 41,151 B ≤ cap **41,267 B (40.3 KiB, owner 25 Dec)** — **PASS** on a fresh non-fixture build after the cap change (101 routes; root CSS 40.2 KiB, 116 B left) |

Gates rerun after the class-only commit: ONBOARD-FIX-1 13/13 + 29/29, ONBOARD-1-C 12/12 + 37/37, DESIGN-V2-LEDGER 8/8,
BRAND-ICONS-1 8/8, NAV-1 18/18, FORM-VALIDATION-STYLE 8/8, FORM-ERRORS 7/7, PRIVACY-1-A 11/11, LEGAL-PAGES-1 10/10,
ADMIN-SHELL-1 6/6, UX-1b 8/8. The full offline list runs again before any push.

### Security-gate diffs (decision 1: re-point only) — **approved by the owner by name, 25 Dec 2026, exactly as listed**

Any other security-gate diff = stop and ask.

All of these are route → file changes. Every rule and every assertion is unchanged.

1. **PAGE-AUTH** (`scripts/test_page_auth.cjs`):
   - The route → file map knows the optional catch-all: one file serves the 13 pinned Settings URLs. The pin is exact;
     any other URL on it fails P-01 (+2 negative controls).
   - The 2 popup pages are reviewed and must refuse a signed-out visitor (P-08, +1 negative control).
   - The signed-in list, P-02 middleware and P-09's 16 lane pages are unchanged. 18/18.
   - To make P-08 able to run the guard, each Settings page now `await`s it itself (`renderSettings`).
2. **PRIVACY-1 PA-05** (`scripts/test_privacy1_a.cjs`): the file path only, from the deleted
   `settings/privacy/page.tsx` to `components/settings/danger-zone.tsx`. Same flag ternary, same mailto, same import.
3. **F8 PF-05** (`scripts/test_f8_profile.cjs`): the flag → 404 rule is checked on the catch-all and both popup pages
   (it was the old `/settings/profile` file).
4. **ONBOARD-1-C OC-06 / OC-11** (Phase C security rules):
   - Same rules on the new files: signed-in list unchanged, guard before any read, 404 off-flag, sign out all = the same
     `logoutAction` behind a confirm, PRIVACY-1 block reused.
   - OC-05 now also allows `full_name`, only in `saveProfileAction`, cleaned on the server (+2 negative controls).

Non-security follow-ups, path or anchor only:
- LEGAL-PAGES LP-10 → danger-zone.
- LEARN-CANONICAL L2-07: `/settings/exams` is served by the catch-all.
- NAV-1:
  - No menu language control (owner decision).
  - Animal avatar.
  - Optional catch-all in the route resolver.
- UX-1b: catch-all route, and the layout with the `{modal}` slot.
- SEO-1: the `@modal` slot adds no URL.
- ADMIN-SHELL-1 AS-6: anchor includes the icon.
- Live gates, expectations only (they never ran locally):
  - NAV1-STUDENT S-4: `lang === 0`.
  - FLAGS-LIVE FL-6: marker `data-settings-window="page"`.

## Sizes (local server-checks build, fixed CI key; laptop bytes are close to, not equal to, CI's)

| Route | Bytes (gzip JS) | Cap |
|---|---|---|
| `/(site)/settings/[[...section]]/page` | 140,916 (137.6 KiB) | none yet — under the 180 KiB ceiling; `--write` records it |
| `/(site)/@modal/(.)settings/page`, `…/[section]/page` | 140,915 | none yet (ceiling 180 KiB) |
| `/(site)/profile/page` | 130,414 (127.4 KiB) | none yet (ceiling 180 KiB) |
| `/(site)/dashboard/page` | 120,605 | 122,368 (unchanged: the popup slot adds nothing to other pages) |
| `css:/layout` | 41,151 | **41,267 (40.3 KiB)** — raised from 40,960 by the owner, 25 Dec, ledger note in `scripts/ci/route-js-budget.json`; if CI measures over 40.3 KiB: stop and ask |
| old `/(site)/settings/profile/page` | — (route removed) | 120,832 (stale cap; `--write` drops it) |

How the stylesheet came down:
- First build: 41,433 B. One-off values became shared classes: −282 B.
- What is left is the window's own layout: the desktop two-column grid and size, and the phone bottom sheet.

Worker route count goes down (13 pages out, 3 + 1 slot default in), under `maxRoutes` 245. WORKER-SIZE is measured by
the CI worker probe on push.

## Screenshots (fake data, outside the repo)

- What was shot: 29 targets × phone 390×844 + desktop 1440×900 = 58 shots, all HTTP 200.
  - The avatar menu.
  - Every category, direct load.
  - `/settings` and `/profile` by client navigation from the dashboard.
  - Every popup.
  - The 5 delete steps.
  - Add-exam search, study time, exam dates, language, personal details.
  - Edit profile, plus its `/settings/avatar` deep link.
- Landmarks recorded per shot: **1 header, 1 footer, 1 main, 1 avatar in all 58**, on direct load and after client
  navigation. Client navigation opens the popup (`data-settings-window="modal"`); a direct load or refresh opens the page.
- Fixed after the first pass:
  - Phone panes had a 40 px empty strip.
  - The Edit profile popup inherited centred text.
  - "You sign in with Google" was shown when the sign-in method was unknown.
  - A deep-link popup reopened on a later visit.

## Deviations from v4 (with reasons)

1. Own study time (stepper 10 min–10 h): **"soon"**. The database takes only 15/30/60/90/120 until migration 187 (Part B).
2. Qualification has no "Post-graduate": the column's CHECK has 10th / 12th / graduate only → **Part B adds Post-graduate to the qualification check in migration 187** (owner, 25 Dec).
3. Phone row: "soon" (Part B: +91 check on the existing column).
4. Password: popup with "soon" + the existing reset-by-e-mail link (decision 2). In-app change needs the
   Reauthentication e-mail (EMAIL-OTP).
5. Delete, final step:
   - Today's e-mail request with today's copy. The 15-day text and "Sign in and tap Restore within 15 days" show only
     after Part B (decision 3).
   - With deletion ON, PRIVACY-1's unchanged block shows instead of the survey (the survey joins it in Part B).
6. Edit profile shows the 10 student animals + initials (v4 shows 8 sample animals).
7. Help › "Privacy, Terms and Refunds" links to the three existing legal pages.
8. Legal pages still say "username": legal text is the owner's / CA's, not changed here.
9. Display name is required when saving Edit profile (1–40 letters, spaces, . ' -). It is pre-filled from the account
   name.

## Owner decisions (25 Dec 2026)

- css:/layout cap raised to 40.3 KiB = 41,267 B (not 40.5), ledger entry naming ONBOARD-FIX-1 Part A. If CI measures over
  40.3 KiB, stop and ask.
- Security-gate changes 1–4 approved by name, exactly as reported. Any other security-gate diff = stop.
- Part B addition: Post-graduate in the qualification check (187).
- Migration numbers (owner; first relayed by the EMAIL-OTP lane, then confirmed): OTP-ATTEMPT-LIMIT = 186; Part B = 187 (profile data) + 188
  (deletion).
- Screenshots OK, then "release" (owner, 25 Dec). Fix-forward OF-12 lane-only approved; renumbering confirmed by the owner.

## Release (25 Dec 2026, owner "release")

1. Rebased onto main `d748d782` (MFA-LIST-400-FIX, 5 commits), clean. `.next` deleted. OFFLINE-LOCAL **257/257** on Node
   20.19.4; production build + 4 server-check modes 14/14; ROUTE-JS-BUDGET PASS (root CSS 40.2 KiB ≤ 40.3).
2. Pushed main `42cd223e`. Push run 51735297671 **RED**: ONBOARD-FIX-1 OF-12 "cannot diff against the fixed base". CI's
   checkout is shallow, so base `9727abda` was missing; locally the full history hid it. Deploy 51735297695 refused at
   its CI gate, so production stayed `d748d78`. Stopped and reported.
3. Fix-forward (owner-approved: OF-12 lane-only, nothing else): OF-12 runs only with `--lane`; its negative controls
   stay in `--self-test`. Proven in a depth-1 clone: the default run passes 12/12, self-test 29/29, and `--lane`
   reproduces the CI failure. Backlog **CI-SHALLOW-SAFE** (HIGH) added. Migration renumbering recorded (187 + 188).
   `.next` deleted, OFFLINE-LOCAL **257/257**, server checks 14/14.
4. Pushed main `6b6be1dc`. Push run 51744290012 green (scope, offline, server-checks, worker-probe). Deploy 51744289917
   green: staged smoke 59 passed and post-promotion smoke 57 passed, 0 FAIL lines; both smokes have 3 warnings, the same
   count as the previous release. WORKER-SIZE 18,244 KiB ≤ 22,528 KiB; ratchet 11 buckets within pins (235 routes);
   STARTUP-CF 21 ms of 1000.
5. Production `/api/health` = `6b6be1d`. Anonymous check: `/settings`, `/settings/account`, `/settings/preparation` and
   `/profile` → 307 to `/auth/login?next=…`; `/settings/account/delete` → 404 (deletion switch OFF, unchanged).
6. **One full dispatch 51747730815** (live=true, admin_mfa=true) on `6b6be1dc`: **green on attempt 1**, 13 jobs, 0 FAIL
   lines, zero QS-MFASESSIONGONE. PAGE-AUTH 18/18, ONBOARD-1-C-LIVE, ONBOARD-1-LIVE, FLAGS-LIVE 5/5, ONBOARD-FIX-1 12/12
   + 29/29, QA-SESSION-PROBE 4/4 in every job.
   - `scripts/live/test_nav1_student.cjs` (S-4) is not in any CI job: its expectation change is pinned only.

Open: the owner's signed-in check of Settings and Profile, desktop + phone. Part B (187 + 188) waits for the owner's
"go DB" and the Privacy Policy text.
