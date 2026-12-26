# MOCK-RULES Phase 2 — Step 0 (read-only)

**Status: OPEN.** This is a report only. Nothing was built, no database was touched and no script that connects was run.
Read on main `f901a337` (origin/main, 27 Dec 2026). Phase 1 is live (`dc3cfa4d`). Worktree `E:/cl-mock-rules-2`,
branch `docs/mock-rules-2-step0`.

**Design source.** Decision #105 and the product doc MOCK_RULES_FREE_PRO. **That doc is not in the repository, and a
Drive search did not find it.** This report works from the rule list in the Step 0 brief (27 Dec). Details that list
does not give are open questions in §8. The code cites "decision 105" in `lib/assessment/ranking.ts:2`,
`components/assessment/result-view-client.tsx:217` and `lib/settings/avatar.ts:6`.

**Headline.**
1. **Today nothing on the server counts how much a Free student uses.** The only Free/Pro gate is the per-item
   `canAccess` (`lib/access/policy.ts:37`, which calls `fn_access_allowed`). It is open to everyone, signed-out visitors
   included, while `access_settings.paywall_enabled` is false. That is the seeded value (migration 141:38,48 and
   141:97-99). The old quota path was dropped in PAY-1 B3 (migration 148:30-32).
2. **Re-attempts are the other way round from #105.** Pro cannot re-attempt a full mock: the DB trigger allows one
   submitted attempt per non-daily mock, for everyone. Free can re-take any daily or "sectional" mock every day.
3. **The builder has none of the #105 selection rules.** `fn_mock_build` takes the oldest questions of the section's
   subject. It has no topic blueprint, no difficulty mix, no freshness and no shortfall log. Daily mocks are built once,
   so **the same daily paper repeats every week**.
4. **Ranking is computed on each read**, with the Phase 1 order. There is no snapshot, no midnight final, no Global
   Rank, no Courage Rating and no global leaderboard.

---

## 1. Gap table — every #105 rule against the code today

"Server" means enforced by the server or the database, not only shown in the UI.

| # | #105 rule | State | Where it is enforced today (server side) |
|---|---|---|---|
| 1 | Mock names (fixed names per kind) | **partly** | Daily only: `<Exam> Daily <Day> Mock`, slug `<exam>-daily-<weekday>-mock`, made by the admin Programs page (`services/admin.service.ts:1053-1195`). There are no names for weekly mocks or the All India Mock |
| 2 | Daily cycle | **partly** | 7 weekday templates, each with **one** mock built once (`fn_mock_build` returns `ALREADY_BUILT` and never rebuilds, migration 163:200-206). The paper repeats weekly. One attempt per IST day (trigger `trg_enforce_mock_attempt_lifecycle`, 065:484-523). **No date check:** any weekday's daily can be started on any day by id (`startOrResumeAttempt` `services/assessment.service.ts:1214`; `MockReadinessService.isStartable` `services/mock-readiness.service.ts:141-149`). No cron creates or rotates dailies; the only workflows are account-erase, payments and CI |
| 3 | Weekly cycle (Sunday mock) | **missing** | — |
| 4 | Courage All India Mock | **missing** | Live-test schema 044–050 (events, registration, ranking snapshots, rewards) was **never applied** (ledger 064:84-90), and `LIVE_TESTS` is off. Usable as a design reference only; its rank order differs from #105 (047:219-231) |
| 5 | Official marking (net marks, negative marking) | **built** | Scoring at submit; `test_results.total_score` is net; pattern/section `negative_mark` is copied by `fn_mock_build` (163:281) |
| 6 | Per-mock rank, LeetCode order: net → fewer wrong → less time → earlier submit | **built (P1)** | `compareRank` in `lib/assessment/ranking.ts:51-63`. Server time = `submitted_at − started_at`, capped (`rankRows`, `assessment.service.ts:2282-2301`). Used by the result page and the leaderboard (`getTestLeaderboard` :2402) |
| 7 | First attempt only is ranked; later attempts are practice | **built (P1)** | `firstSubmittedAttempts` / `isFirstSubmittedAttempt` (`ranking.ts:66-82`); "Practice attempt, unranked" note (`result-view-client.tsx:217`) |
| 8 | Test accounts + team never ranked | **built (P1)**, slow read | `isRankingExcluded` (`ranking.ts:24`); `accountFlags` pages `auth.admin.listUsers` (≤ 20 pages, fails closed, `assessment.service.ts:2324-2346`). A SECURITY DEFINER lookup needs a migration (BACKLOG, MOCK-RULES-1) |
| 9 | Daily rank final at midnight | **missing** | Rank is recomputed on every read. A daily mock reuses one `mock_test_id` every week, so its cohort mixes weeks, and a student's attempt "this Monday" is a non-first attempt if they took last Monday's |
| 10 | Rank display stages: < 1,000 band only / 1,000+ / 10,000+, as configuration | **missing** | Only a cohort floor: `RANK_MIN_COHORT = 30`, a placeholder constant (`lib/assessment/display-rules.ts:31`) |
| 11 | Global Rank points (Easy 1 / Medium 2 / Hard 3, first try, unique) | **missing** | `question_versions.difficulty` exists (easy/medium/hard, default medium) but is frozen after DRAFT (`QF_IMMUTABLE_VERSION`, 063:796-806) |
| 12 | Courage Rating (Elo) for Sunday + All India | **missing** | Elo exists only for battles (`user_battle_stats.elo_rating`, 028/029; `BATTLES` off). A pattern, not reusable as is |
| 13 | Leaderboards + privacy switch | **partly** | Per-mock board only. Opt-in = `user_profiles.leaderboard_opt_in`, written only by `fn_set_leaderboard_opt_in` (096; 18+ only); Settings › Privacy switch (`components/settings/privacy-switches.tsx`). Public names = username (`resolvePublicIdentities`). `leaderboard_weekly_snapshots` exists (003d, in the ledger) but no code reads or writes it |
| 14 | Difficulty mix per exam level | **missing** | No level or mix field on `exam_patterns` / `pattern_sections` (002:10-47). Owner rounding rule (largest remainder, ties to Medium) is recorded only in BACKLOG |
| 15 | Blueprint selection | **missing** | Section = one root subject; pick = oldest first (`ORDER BY q.created_at, q.id`, 163:276). No topic slots |
| 16 | Freshness selection | **partly** | Only "a question is never in two full-series mocks" (`fn_mock_question_used_elsewhere`, 163:108-131; scope excludes dailies, 163:87-104). No per-student or cohort exposure. Dailies on one subject draw the same oldest N questions. Unseen-first exists only in practice (`lib/practice/engine.ts:42-47`) |
| 17 | Shortfall logging | **partly** | `MOCK_SHORT` refuses the whole build and rolls back (163:258, 289); the admin sees a sentence; a short day saves as a draft. Nothing is recorded |
| 18 | Auto-recalibration at 30+ attempts | **missing** | Calibration code (`services/adaptive/adaptive-calibration.service.ts:160-215`, `psychometrics.service.ts`) uses thresholds 20 / 100, sits behind `FEATURE_ADAPTIVE` (off), its tables were never applied (039–043, 051: `SUPERSEDED_NOT_APPLIED`), and mock submit writes no evidence. Dead foundation |
| 19 | Free vs Pro table | **partly** | Per-item tier only (`MOCK_TEST '*'` = PRO, a FREE row per `is_free` mock via trigger 143; features per 147). No quantities. See §2 |
| 20 | Re-attempts Pro-only, unranked | **missing / inverted** | Non-daily: one submitted attempt ever, **Pro included** (065:524-547). Daily + `sectional`: one per IST day, **Free included** (065:492). Unranked handling of a later attempt is built (row 7) |
| 21 | Fair play: 3rd tab switch → auto-submit | **partly** | Events are logged: the player counts `tabSwitchCount` (`take/player-client.tsx:506-532`) and posts `tab_hidden`/`tab_visible` to `/api/assessment/proctor-event` → `fn_record_proctor_event` (094). `PROCTOR_LOG_ENABLED: "true"` (`wrangler.jsonc:43`). **Nothing auto-submits on switches**; auto-submit is time-only (`player-client.tsx:890-947`), and the server never counts the events toward a decision |

## 2. Free vs Pro enforcement (the #177 Q6 launch condition)

**Where entitlement is checked.**
- `isProEntitlement` (`lib/admin/students-core.ts:92`) is **admin-side only**: student pages, the dashboard and the
  students directory. It mirrors `fn_has_pro` (114) and decides nothing for a student.
- The student-side rule is the central access policy. `canAccess` / `accessMany` / `accessTier` (`lib/access/policy.ts`)
  call `fn_access_allowed(_many)` / `fn_access_tier` (141, 147). The tier order is: exact row → explicit series row →
  kind `'*'` → PRO (141:51-77). The file's own rule says no Pro rule may be written anywhere else.
- `hasPro()` (`lib/payments/pro-server.ts:79`, `fn_has_pro`) is used only by billing (`services/billing.service.ts:133`).
- Mock start calls `canAccess("MOCK_TEST", id)` **only for a new attempt** (`assessment.service.ts:1321`). A resume is
  not re-checked.
- With the paywall switch off, every check answers "allowed", for every item. `wrangler.jsonc` also has
  `PAYMENTS_ENABLED` and `PRO_ENABLED` = "false"; `keep_vars: true` means the dashboard values could differ, and those
  were not checked.
- One check ignores the switch: `fn_answer_blocked` (143:15) keeps questions of PRO-tier mocks out of practice and
  Memory Lock.

**What a Free student can do today that #105 forbids.** The table assumes the paywall is ON. With it OFF, which is
today's state, add "every Pro item" to every row.

| #105 Free limit | Today | Server check today | Gap |
|---|---|---|---|
| No re-attempts | Daily + `sectional` mocks: a new attempt every IST day. Full mocks: none, for anyone | Trigger 065 (`sectional` counted as daily at 065:492; `isDaily` at `assessment.service.ts:1262-1267`) | Free re-takes every daily and sectional mock daily. Pro cannot re-attempt a full mock at all |
| No archive | No archive concept. Any published daily (any weekday) and any past CA daily quiz (`ca-daily-<date>`, `current-affairs-daily-quiz.service.ts:270,416`) can be started by id on any day | `canAccess` only | Free has the whole archive |
| Series: 1 mock | `test_series` + `mock_tests.series_id` (034) exist; no student route; tier uses an explicit `MOCK_SERIES` row as parent (141:66-73) | None counts mocks per series | Every free-tier mock of a series |
| Sectional: 1 per subject | `test_type='sectional'`, same start path | None per subject | Unlimited sectionals, plus a daily re-take of each |
| PYQ: 1 paper | `pyq_shift` type exists (002:75) but is not served as a product; past papers are a question tag (174) | None | No paper count |
| Topic tests: 3 per day | `/practice` → `lib/practice/server.ts` (`PRACTICE_ENABLED: "true"`); `topic_test` type unused | **No `canAccess`.** Only a rate limit in `fn_check_practice_answer` (30/min, 1,500/day, 167:542) | Unlimited topic sets per day |
| Drill: latest 20 mistakes | `/mistakes/drill` → `MistakeService` (`services/mistake.service.ts:1562`: size 1–20; candidates from the **whole** vault, priority order) → `fn_generate_mistake_drill` / `fn_submit_mistake_drill` | `FEATURE MISTAKE_DRILLS` inside both RPCs (147:681, 786), seeded **PRO** | Paywall off: drills over the whole vault. Paywall on: drills blocked for Free entirely, which is **stricter** than #105 |

**Other ways into a test.**
- Adaptive (`FEATURE_ADAPTIVE`, off): `canAccess` at `adaptive-session.service.ts:301`, but it falls back to any mock
  row when no container is found (:284-289).
- Live tests (off): no `canAccess`. `is_premium_only` is checked against a status column that nothing writes.
- Battles (off): FREE rooms only.
- Custom practice: dead (EXECUTE revoked, 090).
- Dead quota UI: `premium_system_configs` and `user_entitlements.custom_limits` are written by the admin
  "Edit Quotas" screen (`admin-premium.service.ts:694,806`) but read by nothing; `QUOTA_EXHAUSTED` in
  `app/api/assessment/adaptive-step/route.ts:51` is dead too. Phase 2a should retire or reuse these, not leave two quota
  systems.

## 3. Ranking

**What exists (Phase 1).**
- One pure rule, `lib/assessment/ranking.ts`, used by the result page (`realCohortStanding`, `assessment.service.ts:2309`)
  and the leaderboard (`getTestLeaderboard` :2402, `lib/assessment/leaderboard.ts`).
- Tie-break order: net marks → fewer wrong → server time → earlier `submitted_at`. Equal on all four = the same rank.
- First submitted attempt only; test accounts and the team are excluded.
- A cohort floor of 30 (`RANK_MIN_COHORT`, a placeholder).
- Public rows only for opted-in 18+ students; the viewer always sees their own rank. Usernames only, never real names.
- Gates: MOCK-RULES1-P1 (`scripts/test_mock_rules1_p1.cjs`) and LEADERBOARD-GATE-1 (`scripts/test_leaderboard_gate1.cjs`).

**What is missing for each #105 piece.**

| Piece | Needs |
|---|---|
| Daily final at midnight (IST) | An **occurrence key** on the attempt (IST date for dailies; event id for weekly / All India), so a reused daily paper ranks per day. Rank snapshot tables (`mock_rank_snapshots` + `mock_rank_entries`: occurrence, version, `final_at`) written by a job at **00:00 IST = 18:30 UTC**. Job runner options: a Worker cron trigger (one exists, `wrangler.jsonc:81`, finalize-attempts at 02:00 IST) or a GitHub Actions cron calling `/api/cron/*` with a bearer (as `payments-reconcile.yml` / `account-erase.yml`). Before midnight the page says "provisional"; after it, it reads the snapshot. The read path drops `auth.admin.listUsers` for a service-role SECURITY DEFINER "excluded ids among these" function (+1 SECDEF allow-list and pins) |
| Rank display stages | A config row (`rank_display_stages`: cut-offs 1,000 / 10,000 and what each stage shows), read by the result page and the board. Owner: how it relates to the 30 floor |
| Global Rank | A first-try ledger, `question_first_tries` (user, question PK, correct, difficulty used, points, source, at), written in the submit transaction and by practice answer checks if practice counts. A per-exam and global total, materialised by the nightly job. Difficulty comes from the authored value until recalibration exists (§4) |
| Courage Rating | `user_ratings` (user, exam?, rating, games, provisional) + `rating_events` (event, before, after, expected, K). Updated only from **final** snapshots of Sunday and All India mocks (multi-player Elo over the snapshot order), in the same job |
| Leaderboards | Global, per exam, weekly, Rating. They read snapshots only, show opted-in rows only (the existing switch "Show me on mock leaderboards"), apply the display stages and use usernames. Either reuse `leaderboard_weekly_snapshots` (exists, unused; its type CHECK would need a new value) or replace it in the same migration; the owner decides |

## 4. Blueprint, difficulty mix, freshness, shortfall, recalibration

| Item | State | Evidence and what is needed |
|---|---|---|
| Blueprint (section × topic × count) | **missing** | `pattern_sections` = subject, count, marks, negative mark, choice group. Needs a blueprint table (e.g. `pattern_blueprint_slots`: section, topic or sub-topic, count, optional difficulty override) rather than more section columns |
| Difficulty mix per exam level | **missing** | Needs an exam level + mix (Easy/Medium/Hard %) as config, and the owner rounding rule (largest remainder per section, ties to Medium: 7.5 / 11.25 / 6.25 → 7 / 12 / 6) as a pure function plus a SQL mirror |
| Freshness | **partly** | Only the full-series no-reuse rule. Needs, for dailies and weekly, a cohort exposure window (not used in the last N papers of the exam) and a preference for least-exposed questions. Dailies also need **a fresh paper per day** (a build job), which ends the weekly repeat (row 2) |
| Shortfall logging | **partly** | Needs a `mock_build_shortfalls` row (mock, section, slot, required, eligible, at) written **outside** the rolled-back build. Owner: keep `MOCK_SHORT` exact (refuse), or fill from the next difficulty and log |
| Auto-recalibration at 30+ attempts | **missing** | `question_versions.difficulty` cannot change after DRAFT. Needs `question_difficulty_stats` (version, attempts, correct; first attempts only?) updated at submit, plus a `calibrated_difficulty` used by the builder and Global Rank once attempts ≥ 30. Recomputed by the nightly job. The dead adaptive calibration code is not a base: its tables were never applied |

## 5. PASSAGE-GROUPS P2 overlap — who owns the builder

PASSAGE-GROUPS P2 (migration **192**, reserved) plans to change, per `docs/ops/PASSAGE_GROUPS_STEP0.md` §5 and §9 #9:
- `fn_mock_build`: a set is one candidate of size n, oldest first, taken only if it fits whole;
- `fn_mock_eligible_counts`: counts whole sets;
- `fn_mock_publish`: refuses a broken set;
- the servable function, the no-reuse and medium rules per set, and practice `pickSet`;
- a new **"max sets per section"** setting, default 2, on `exam_patterns` or `pattern_sections`;
- a standing rule: any shuffle or blueprint draw moves a set as one block.

A blueprint engine rewrites the same pick loop (`fn_mock_build`, 163:271-290), the same table (`pattern_sections`) and
`lib/mocks/mock-plan.ts`. Separately, the current-affairs Daily 10Q writes `mock_questions` directly, outside the builder
(`current-affairs-daily-quiz.service.ts:345-362, 495-503`).

**Proposed ownership.**
- **PASSAGE-GROUPS P2 owns the builder first:** `fn_mock_build`, `fn_mock_eligible_counts`, `fn_mock_publish` and the
  max-sets column, in 192.
- **MOCK-RULES 2a, 2b and 2c do not touch the builder at all.** They change the attempt trigger, access and limit
  functions, practice, drills, ranking, snapshots, jobs and the proctor path.
- **MOCK-RULES 2d (blueprint) starts only after 192 is applied and on main.** It rebases on 192's `fn_mock_build`, keeps
  the set-as-one-block rule (a set fills slots of its topic and counts by its questions' difficulty), and puts the
  blueprint in its own table, so the max-sets column stays P2's.
- No two lanes edit `fn_mock_build` at once (owner rule: one DB lane at a time).

## 6. Proposed phases

Migration numbers are assigned later: 191 = Extra e-mail and 192 = PASSAGE-GROUPS P2 are taken. Every phase touches the
STRICT area (attempts, timing, scoring, entitlement), so **every phase release needs one live dispatch** (owner, 19 Dec).
Sizes are estimates, not measured. WORKER-SIZE was 17,863 KiB at the last deploy recorded in `PASSAGE_GROUPS_STEP0.md`, against the 22,528 KiB cap. The take
page is at 149.4 of 149.5 KiB.

### 2a — Free/Pro limits (the #177 Q6 launch condition)
- **Migration (one).**
  - A limits config table, admin-editable like the access policy: kind → Free limit and window. The kinds are
    re-attempt, archive, series, sectional per subject, PYQ, topic tests per IST day, and the drill window.
  - One central DB function, `fn_usage_allowed(kind, key)`, next to `fn_access_allowed`, so no Pro rule lives in app
    code. It is called by the attempt trigger and the practice and drill RPCs.
  - The attempt trigger:
    - `sectional` stops counting as daily;
    - a non-daily re-attempt is allowed only for Pro, and the attempt is marked unranked;
    - Free may start a daily only on its own IST day (archive = Pro);
    - series, sectional and PYQ counts.
  - A practice set-start counter: practice today has no session row, so "3 topic tests a day" needs one.
  - `fn_generate_mistake_drill` takes the latest 20 by `last_mistake_at` for Free, and `MISTAKE_DRILLS` becomes FREE with
    that window. That is a policy change, so DEPLOY-BEFORE-ACTIVATE applies.
  - The limits have their **own switch** (see Q2).
- **App.** Fixed refusal codes from start, practice and drill, shown as one "Free limit reached" state with a Pro link;
  the re-attempt entry for Pro; retire the dead quota screen.
- **Mockups (#127):** the limit-reached states (mock start, sectional, PYQ, 4th topic test, drill window note), Pro's
  "Re-attempt (practice, unranked)" entry, and the result page Free vs Pro split if #105 has one (Q1).
- **Gates.**
  - New: MOCK-RULES2A (offline: a pure mirror of the limit rules, refusal codes, no Pro rule outside the DB function)
    and MOCK-RULES2A-LIVE (CI live job, shard db: trigger and RPC refusals for Free vs Pro QA accounts; it runs only in
    CI, never signed in locally). SECDEF-RATCHET / SECDEF-total pins move for each new DEFINER function.
  - Re-run: MOCK-RULES1-P1, PAY1-B3 (offline + live), DRILL1, F2-practice, MOCK-SAFETY (+ live), RESULT-SEC-1, E1-LIVE.
- **Size:** mostly SQL; +5–15 KiB Worker; the take page is not touched.

### 2b — Per-mock rank final, daily / weekly / All India, fair play
- **Migration (one, or two if All India is split off).**
  - The occurrence key on attempts.
  - `mock_rank_snapshots` + `mock_rank_entries`, and the excluded-ids SECDEF function.
  - The display-stage config.
  - Weekly and All India events (window, fixed names, one attempt, rank final at window end).
  - A server-side switch counter: `fn_record_proctor_event` returns the switch count, and the 3rd `tab_hidden` makes the
    **server** submit the attempt. The client only shows the result, so the decision is never client-only.
- **Job:** a midnight IST final, through a Worker cron or a GitHub Actions cron → `/api/cron/mock-rank-final`.
- **Mockups:** the provisional / final label, the stage displays (band only below 1,000), the fair-play warnings
  (1st, 2nd) and the auto-submitted notice, and the All India Mock page.
- **Gates.**
  - New: MOCK-RULES2B (offline: snapshot order equals `compareRank`, stage display, 3-switch rule) and
    MOCK-RULES2B-LIVE.
  - Re-run: LEADERBOARD-GATE-1, PROCTOR-LOG-1, MOCK-RULES1-P1.
- **Size:** +15–30 KiB Worker. **The take page will go over 149.5 KiB** (about +0.3–0.6 KiB gzip for the warning and
  auto-submit path), so a cap raise or a trim must be asked at build time.

### 2c — Global Rank, Courage Rating, leaderboards
- **Migration (one):** `question_first_tries`, `user_ratings`, `rating_events`, and the leaderboard snapshot use or
  replacement.
- **Job:** the nightly job extends 2b's.
- **Mockups:** global and exam leaderboards, the Rating card on the dashboard and profile, and the Global Rank card.
- **Gates.**
  - New: MOCK-RULES2C (offline: points 1/2/3, first try unique, the Elo maths) and MOCK-RULES2C-LIVE.
  - Re-run: LEADERBOARD-GATE-1, and the privacy / under-18 checks on the opt-in.
- **Size:** +30–60 KiB Worker (new pages).

### 2d — Blueprint, difficulty mix, freshness, shortfall log, recalibration (after 192)
- **Migration (one):**
  - the blueprint table, exam level and mix;
  - the new `fn_mock_build` draw (blueprint → mix with largest remainder → least exposed → oldest; sets as one block);
  - `mock_build_shortfalls`;
  - `question_difficulty_stats` + `calibrated_difficulty`;
  - a daily paper build job, so each day gets a fresh paper.
- **Mockups:** the admin blueprint editor, the shortfall view and the exam level / mix setting.
- **Gates.**
  - New: MOCK-RULES2D (offline: rounding examples incl. 7.5 / 11.25 / 6.25 → 7 / 12 / 6; the pure mirror of the
    draw) and MOCK-RULES2D-LIVE.
  - Re-run: MOCK-MEDIUM (+ live), MOCK-SAFETY (+ live), PASSAGE-GROUPS-P2 (+ live).
- **Size:** mostly SQL; +20–40 KiB Worker (admin).

## 7. Recommendation

1. **Build 2a first.** It is the launch condition, it does not touch the builder, and it can run while PASSAGE-GROUPS
   P2 runs, because P2 owns `fn_mock_build`. Still, only one of the two applies a migration at a time (owner rule: one
   DB lane at a time).
2. Then **2b**, then **2d** once 192 is on main, then **2c**. Rating needs 2b's final snapshots; Global Rank is better
   with 2d's calibrated difficulty, but can launch on the authored difficulty.
3. **Q1 and Q2 should be settled before 2a's Step 1.** Q2 decides whether a Free student at launch is limited while Pro
   cannot yet be bought.

## 8. Open questions for the owner

1. **The #105 doc.** Please add MOCK_RULES_FREE_PRO to the repo (`docs/product/`), so the gates can cite it. It is
   needed for the Free vs Pro table details: what the result page shows Free vs Pro, the exact "archive", and the names
   for weekly and All India mocks.
2. **Limits vs the paywall switch.** Today every check opens when `paywall_enabled` is off, and `PRO_ENABLED` is false.
   Should the Free limits apply at launch even while nobody can buy Pro? If yes, the limits need their own switch rather
   than following the paywall switch (recommended: a separate `limits_enabled`, activated only after the code is on
   production).
3. **Drills.** #105 gives Free the latest 20 mistakes; today drills are PRO (blocked for Free once the paywall is on).
   Make `MISTAKE_DRILLS` FREE with the 20 window in the RPC?
4. **Daily papers repeat weekly.** Until 2d builds a fresh paper per day, is next week's same paper a re-attempt
   (Pro-only, unranked)?
5. **Topic tests, 3 a day.** Does a started set count, or a finished one? Do diagnostics count?
6. **Sectional, 1 per subject.** Per exam or across exams? Ever, or per cycle?
7. **Series, 1 mock.** Is a "series" the `test_series` table (no student route today) or a template/program?
8. **Daily final.** After midnight, are attempts on a past occurrence refused (archive → Pro) or practice?
9. **Rank stages vs the 30 floor.** Do stages replace `RANK_MIN_COHORT = 30` or sit above it?
10. **Global Rank sources.** Mocks only, or practice too? Is "first try unique" across all sources?
11. **Courage Rating.** The start value (1200?), K, a provisional period, and per exam or one global rating?
12. **Builder ownership.** Do you confirm that PASSAGE-GROUPS P2 (192) owns `fn_mock_build` first, and that MOCK-RULES 2d
    rebases on it?
13. **Shortfall.** Keep `MOCK_SHORT` exact and only log it, or fill from the next difficulty and log?
