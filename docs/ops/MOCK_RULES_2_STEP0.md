# MOCK-RULES Phase 2 — Step 0 (read-only)

**Status: OPEN.** This is a report only. Nothing was built, no database was touched and no script that connects was run.
Read on main `f901a337` (origin/main, 27 Dec 2026). Phase 1 is live (`dc3cfa4d`). Worktree `E:/cl-mock-rules-2`,
branch `docs/mock-rules-2-step0`. **Update, 27 Dec:**
- §9 records the owner's decisions;
- §8 answers the open questions from the #105 doc;
- §10 is the 2a build and migration plan, **approved with two changes** (§9). Code waits for the 2a mockup approval.

**Design source.** Decision #105, `product/MOCK_RULES_FREE_PRO.md` in the private docs repository (owner, 11 Dec 2026).
§1–§7 were first written from the Step 0 brief; §8–§10 use the doc itself. The code cites "decision 105" in
`lib/assessment/ranking.ts:2`, `components/assessment/result-view-client.tsx:217` and `lib/settings/avatar.ts:6`.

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

## 8. The 13 open questions, answered (27 Dec 2026)

Sources: the owner's 27 Dec message and the #105 doc (cited by its section names). Questions still open after this are
in §8.1.

| # | Question | Answer | Source |
|---|---|---|---|
| 1 | The #105 doc | Found: `product/MOCK_RULES_FREE_PRO.md`, private docs repository | owner |
| 2 | Limits vs the paywall switch | Own switch `FREE_LIMITS_ENABLED`, **default OFF** in production ("everything free during early access" stays true). The owner flips it at payments go-live. Never tied to the paywall switch. CI tests both states | owner |
| 3 | Drills | Free: all mistakes saved and viewable, **drill the latest 20**. Pro: drill the whole vault + spaced revision | #105 "Mock types" |
| 4 | Daily papers repeat weekly | Daily = "Free that day; afterwards in the Pro archive", one attempt, ranked. The weekly repeat is fixed in 2d (fresh paper and different questions per student, "Question selection"). Until 2d, each IST day is its own occurrence (today's behaviour). Per-occurrence ranking comes in 2b | owner + #105 "Daily Mock weekly cycle" |
| 5 | Topic tests, 3 a day | "Topic Test — 10–20 Q on one topic (from Learn / Mistake Vault) — Free 3 per day, Pro unlimited". The doc does not say what counts (→ §8.1 R3) | #105 "Mock types" |
| 6 | Sectional, 1 per subject | "Sectional Test — One subject — Free 1 per subject, Pro all". Per exam or ever is not said (→ §8.1 R4) | #105 "Mock types" |
| 7 | Series | "Full Mock Series — Free: **first 1 of each series**, Pro: whole series". It is a specific mock, the first one, not "any one". In the code a series is an exam's full-length template; `fn_mock_in_full_series` (163:87-104) already uses that scope (→ §8.1 R5 for medium) | #105 "Mock types" |
| 8 | After midnight | Past daily = Pro archive, as unranked practice. Free is refused | #105 "Daily Mock weekly cycle", "Rules for every mock" |
| 9 | Rank stages vs the 30 floor | Stages: under 1,000 → "Rank #3 today" without "of N", plus the band, top 10 only; 1,000+ → band, number only for the top 100; 10,000+ → full. Thresholds are config. The doc has no minimum cohort (→ §8.1, 2b) | #105 "Rank display strategy" |
| 10 | Global Rank sources | Every mock (daily, Sunday, All India, series, sectional, PYQ) **and topic tests**. First try only, each question once; re-attempts and drills never count. Tie → whoever reached the total earlier | #105 "Global Rank" |
| 11 | Courage Rating | Per exam. Sunday Full Mock + All India (weighted higher), Elo-style. Unrated for the first 5 contests with percentile points (Top 5% +70 … bottom 50% −20). From the 6th contest it starts at 1,500 + those points. K and the All India weight are not given (→ §8.1, 2c) | #105 "Courage Rating" |
| 12 | Builder ownership | **Accepted:** PASSAGE-GROUPS P2 (192) owns the builder. 2a, 2b and 2c don't touch it. 2d starts after 192 is on main | owner |
| 13 | Shortfall | Borrow from the neighbouring level (Hard → Medium → Easy), never skip a question, log the shortfall (2d) | #105 "Difficulty mix" |

**Things the #105 doc adds that the first draft of §1 missed (no change to 2a).**
- **Names.** Daily Mock · Subject Day (Mon–Thu), Daily Mock · Combo Day (Fri–Sat), Sunday Full Mock (the Sunday
  daily), Courage All India Mock, Full Mock Series, Sectional Test, Previous Year Paper, Topic Test, Mistake Drill and
  Current Affairs 10.
- **The weekly mock is the Sunday daily**, not a separate product.
- **The All India Mock is monthly:** the last day of the month, 11:00 IST, late entry to 11:15, results at 13:00, a
  certificate, then the Pro archive as practice.
- **The daily window is 05:00–24:00 IST.**
- Result split: Free gets score, accuracy, sections, solutions, weak topics and position. Pro adds percentile, time per
  question, topper comparison and rank prediction.
- Every new attempt shuffles question and option order.
- Fair play: ignore very short blurs, show "1 of 3", never lose saved answers, and it applies on phones.
- COINS_SYSTEM: "Pro re-attempts earn nothing".
- Calibration: 30+ **first** attempts; over 70% correct = Easy, 40–70% = Medium, under 40% = Hard.

### 8.1 Still open for the owner → decided

**For 2a — DECIDED as recommended (owner, 27 Dec 2026):**

| # | Question | Decision (was the recommendation) |
|---|---|---|
| R1 | **What does switch OFF mean?** (a) everyone is treated as Pro: re-attempts as practice and the daily archive for all; or (b) exactly today's behaviour | **(a).** It is what "everything free during early access" says, and it runs the Pro paths in production before payments. It is still a visible change at release: full mocks get a "Re-attempt (practice, unranked)" button for everyone |
| R2 | **The daily window 05:00–24:00 IST.** Enforce it in 2a? It is a live rule for everyone, not a Free limit, so it would not sit behind the switch | Yes, in 2a, for everyone. Before 05:00 = not open yet; yesterday's paper is the archive |
| R3 | **What counts as a topic test?** | A Topic Test set counts when it is **served** (started), not when finished; "Practice again" is a new set. The exam diagnostic and the practice block on a mock's result page do not count. The day is the IST date |
| R4 | **Sectional, 1 per subject: scope** | Per (exam, subject), ever. Any started attempt counts, an abandoned one too; otherwise abandon-and-switch is a way around it |
| R5 | **Series "first 1": per medium?** | Yes: the first published mock (by `published_at`, then `created_at`) of each full-length template **per medium**, so a Hindi-medium student gets the first Hindi mock |
| R6 | **PYQ** | No Previous Year Paper product exists yet (`pyq_shift` is unused). Build the limit now for `pyq_shift`, 1 per exam: it limits nothing until papers exist |
| R7 | **Current Affairs 10** | Free in both columns, so it is exempt from every limit, past days included |
| R8 | **Drills at go-live** | Today `FEATURE MISTAKE_DRILLS` is PRO, so it blocks Free once the paywall is on. At payments go-live the admin sets it to FREE on /admin/access, in the same step as flipping the switch; the latest-20 window then keeps the Pro part. This is a policy row, not a migration, and DEPLOY-BEFORE-ACTIVATE applies |
| R9 | **"Latest 20"** | The 20 most recent vault entries by `last_mistake_at` that are not yet mastered |
| R10 | **Practice re-attempts and rewards** | No coins (COINS_SYSTEM) and no streak day. Wrong answers still go to the Mistake Vault |
| R11 | **Shuffle** | 2a re-attempts keep the same order. The #105 shuffle goes with 2d (it must move a passage set as one block, the PASSAGE-GROUPS standing rule) |
| R12 | **Result-page Free/Pro split** (percentile, time per question, topper comparison) | Not in the owner's 2a scope. Recommended with 2b (the rank display stages change the same block) |

**For later phases (not needed for 2a):**
- 2b: keep a minimum cohort under the stages or not?
- 2c: Elo K and the All India weight; Global Rank "This month" tab timing.
- The All India Mock certificate (#105 links it to badges and the certificate system).

## 9. Owner decisions (27 Dec 2026)

**First message:**
- **Q2:** own switch `FREE_LIMITS_ENABLED`, default OFF in production, flipped by the owner with payments go-live,
  never tied to the paywall switch, CI tests both states.
- **Q1:** the #105 doc is `product/MOCK_RULES_FREE_PRO.md` (private docs repository).
- **Ownership accepted:** PASSAGE-GROUPS P2 owns the builder (192). 2a, 2b and 2c don't touch it. 2d (blueprint,
  difficulty mix, freshness including the weekly repeat of daily papers) starts after 192 is on main.
- **2a scope:**
  - server-side Free limits per #105, behind the switch: series 1, sectional 1 per subject, PYQ 1 per exam, topic tests
    3 a day, drill the latest 20, daily that day only for Free with the archive for Pro;
  - Pro re-attempts as unranked practice (the one-submitted-attempt rule is fixed for Pro only);
  - the first attempt stays the only ranked one;
  - plain upgrade messages, mockup first (#127);
  - migration number assigned at release.

**Second message: 2a APPROVED with two changes.**
1. **No name-based logic.** "Daily vs stand-alone sectional" comes from a real field set in the 2a migration, never from
   "-daily-" in a name. Existing mocks are backfilled explicitly and listed in the report.
2. **The `free_limits_enabled` toggle is OWNER-ONLY**, the same rule as the payments / pricing pages: others see it
   disabled, the server checks it, and every change writes an audit row.

Also decided:
- R1–R12 as recommended (§8.1).
- The payments go-live checklist (backlog PAYMENTS-GO-LIVE) gets: flip `free_limits_enabled` + set Mistake Drills to
  FREE on the access page, in the same step.
- **Next:** wait for the architect's 2a mockup (5 screens) and the owner's approval before any code.

## 10. Phase 2a: Free limits + Pro re-attempts (APPROVED with the §9 changes; code waits for the mockup approval)

Branch `feat/mock-rules-2a` in a new worktree off main, after the mockup is approved. Nothing in it touches the builder
(`fn_mock_build`, `fn_mock_eligible_counts`, `fn_mock_publish`, `pattern_sections`).

### 10.1 The switch (owner-only)
- **Where it lives.** `access_settings.free_limits_enabled boolean NOT NULL DEFAULT false`, called `FREE_LIMITS_ENABLED`
  in the admin, the docs and the gates.
- **Why a database column and not a Worker variable:** the limits are enforced by the attempt trigger and the RPCs, and
  they cannot read Worker variables. A Worker variable would also let the app and the database disagree.
- **Owner-only, checked in three places:**
  - **Page:** /admin/access already requires `pricing.manage`, an owner-only permission (`lib/auth/permissions.ts:118`,
    the rule the payments and pricing pages use). The switch renders **disabled** for any viewer without that
    permission.
  - **Action:** a new `setFreeLimitsAction`, guarded by `guardAdminAction({ permission: "pricing.manage" })`, with a
    typed confirmation phrase like the paywall switch.
  - **Database:** `fn_set_free_limits_enabled(boolean)` is called with the **Owner's own session**, like the team
    functions (no service role). Inside, it refuses unless `fn_is_owner()` (migration 178:220: the Owner and the MFA
    rule) and writes the audit row (actor, old → new) in the same transaction. A refused call writes nothing.
- **No link to the paywall switch:** a separate control with its own label, and the database never reads one from the
  other.
- **Default OFF.** The migration only adds the column (false). The owner flips it at payments go-live
  (DEPLOY-BEFORE-ACTIVATE: code on production first).

### 10.2 The mock kind is a real field
- **New template columns:**
  - `mock_templates.mock_kind text NOT NULL`, CHECK in (`DAILY`, `CA10`, `SERIES`, `SECTIONAL`, `PYQ`, `OTHER`). 2b
    adds `ALL_INDIA` in its own migration.
  - `mock_templates.daily_weekday smallint`: the ISO weekday 1–7 (Mon–Sun). CHECK: set if and only if `mock_kind =
    'DAILY'`.
- **One kind per template:** every mock of a template has the same kind (a daily template has one mock; the CA10
  template has one mock per day).
- **The rules read only these columns.** No rule in 2a reads a slug, a title or `test_type` text patterns. The
  decision function, the trigger, `startOrResumeAttempt`'s daily branch (`assessment.service.ts:1262-1267`) and the
  student schedule (`:837-873`) all switch to `mock_kind` / `daily_weekday`.
- **Writers set the field explicitly.** There is no default, so a writer that forgets fails closed at the insert.
  Writers found today (the build re-greps):
  - the admin mock create path (`app/(site)/admin/actions.ts:1131-1142`): kind from the admin's choice (full length →
    `SERIES`, sectional → `SECTIONAL`, PYQ → `PYQ`, else `OTHER`);
  - the daily program (`services/admin.service.ts:1102-1126`, `:1348-1386`): `DAILY` + the weekday of the day being
    saved;
  - the current-affairs quiz template insert (`services/current-affairs-daily-quiz.service.ts:306`): `CA10`.
- **Backfill: explicit, listed, checked.**
  1. At build time (after CI-DB-WAIT, read-only, SAFE-NET masking), every existing template is listed: id, exam,
     current `test_type`, its mocks' titles, and the proposed kind + weekday.
  2. **The list goes into the 2a report for the owner to check before the apply.** Slugs and the daily-program
     settings are used only by a person reading them for this one list; no rule uses them.
  3. The migration backfills **by explicit template id**, one `UPDATE … WHERE id IN (…)` per kind and per weekday,
     taken from the approved list.
  4. The migration then **aborts** if any template is still unclassified (one created between the list and the apply),
     and only after that sets `NOT NULL`.
- **Name-based logic left outside 2a, unchanged:**
  - `fn_mock_in_full_series` (163:87-104) uses slugs for the builder's no-reuse scope. It is builder code, so
    PASSAGE-GROUPS P2 / 2d owns it, and 2d moves it to `mock_kind`.
  - The 065 trigger body's slug test is **replaced** in 2a.
  - Both are listed in the backlog.

### 10.3 One rule, in the database
"Free-limited" = the switch is ON **and** `fn_has_pro(user)` is false. With the switch OFF, everyone is treated as Pro
(R1 a).

`fn_mock_attempt_decision(p_user uuid, p_mock uuid) → text`. It is SECURITY DEFINER, service-role only, and it is the
one place the attempt rules live. The trigger enforces it; the pages call it read-only to show the right button or
message.

| `mock_kind` | No submitted attempt yet | Already submitted |
|---|---|---|
| `DAILY`, the IST weekday = `daily_weekday` and the time is 05:00–24:00 IST (R2) | `RANKED` | Same day: `REFUSED_ONE_ATTEMPT` (everyone; #105 "Daily … one attempt") |
| `DAILY`, any other day or time (the archive) | Free-limited: `REFUSED_ARCHIVE_PRO`. Otherwise `PRACTICE` | Free-limited: `REFUSED_ARCHIVE_PRO`. Otherwise `PRACTICE` |
| `CA10` | `RANKED` (today's per-day rule; exempt, R7) | as today |
| `SERIES` | Free-limited and not the first mock of the template for this medium (R5): `REFUSED_SERIES_PRO`. Otherwise `RANKED` | Free-limited: `REFUSED_REATTEMPT_PRO`. Otherwise `PRACTICE` |
| `SECTIONAL` (a stand-alone Sectional Test) | Free-limited and another `SECTIONAL` mock of the same exam + subject already started (R4): `REFUSED_SECTIONAL_LIMIT`. Otherwise `RANKED` | as the row above |
| `PYQ` | Free-limited and another `PYQ` mock of the same exam already started: `REFUSED_PYQ_LIMIT`. Otherwise `RANKED` | as the row above |
| `OTHER` | `RANKED` | as the row above |

How the codes are used:
- `RANKED` and `PRACTICE` let the insert through.
- `PRACTICE` sets the new column **`test_attempts.is_practice = true`**. It is written only by the trigger and can never
  be changed afterwards; existing rows stay false.
- The existing access-policy check (`canAccess`, the paywall tier) and the readiness check still run first, unchanged.
- **A daily-program single-subject day is `DAILY`**, because of the field, whatever its `test_type`. A stand-alone
  Sectional Test is `SECTIONAL` and gets one ranked attempt like any mock.

### 10.4 Database changes (one migration; number at release)
- **Columns:**
  - `access_settings.free_limits_enabled` (default false);
  - `mock_templates.mock_kind` + `daily_weekday`, with the explicit backfill and the abort check (§10.2);
  - `test_attempts.is_practice` (default false, immutable).
- **Table:** `topic_test_starts` (user, topic, IST date, at). RLS: a student reads their own rows only; writes only
  through the function below.
- **New functions (SECURITY DEFINER, +4 on the SECDEF allow-list and pins):**
  - `fn_free_limited(user)`;
  - `fn_mock_attempt_decision(user, mock)`;
  - `fn_start_topic_test(topic)`: runs as `auth.uid()`; refuses `TOPIC_LIMIT` at the 4th set of the IST day when
    Free-limited, else records the start;
  - `fn_set_free_limits_enabled(boolean)`: Owner's own session, `fn_is_owner()`, audit row.
- **New bodies:**
  - `trg_enforce_mock_attempt_lifecycle`: reads `mock_kind`, calls the decision, raises its code, sets `is_practice`. It
    keeps the advisory locks and the "one in-progress attempt" rule. Practice attempts are not held to the one-per-day
    rule.
  - `fn_generate_mistake_drill`: when Free-limited, candidates are only the latest 20 (R9). The feature check inside
    stays as it is.
- **Rollback file:** it states its chain (ROLLBACK-CHAIN-1), restores the 065 trigger body and the 147 drill body, and
  drops the new columns.
- Types are regenerated.

### 10.5 App changes (server first; the UI is plain text)
- **`startOrResumeAttempt`** (`services/assessment.service.ts:1214`):
  - it returns a typed refusal code instead of `null`;
  - the app-side "a submitted attempt exists → stop" (`:1302-1308`) is removed, because the decision function decides;
  - the daily branch reads `mock_kind`;
  - a `PRACTICE` decision creates the practice attempt.
- **Writers** set `mock_kind` / `daily_weekday` (§10.2).
- **Ranking** (`lib/assessment/ranking.ts`): an `is_practice` attempt is never ranked, even if it is the student's first
  submitted attempt of that mock (a Pro archive attempt). The first-attempt-only rule stays.
- **Submit:** no coins and no streak for `is_practice` (R10). The "Practice attempt, unranked" note also shows for
  `is_practice`.
- **Mock page / instructions:** Start, or "Re-attempt (practice, unranked)", or one plain upgrade message per refusal
  code. The take page never sees a refused start: it goes back to the mock page with the code.
- **Practice** (`app/(site)/practice/session/page.tsx`): calls `fn_start_topic_test` before it serves a Topic Test set,
  and shows the limit message on `TOPIC_LIMIT`. The answer check (`fn_check_practice_answer`) is unchanged, so lessons
  and other callers are not affected.
- **Drill page:** a one-line note when the window applies. `MistakeService` mirrors the 20 window in its candidate read.
- **/admin/access:** the owner-only `FREE_LIMITS_ENABLED` switch (§10.1).
- **Not in 2a:** the dead "Edit Quotas" screen. A backlog entry is proposed to retire it.

### 10.6 Mockup first (#127): the architect's 5 screens, phone + desktop, before any code
1. Mock page, Free, one state per refusal code. Draft copy, plain:
   - "Re-attempts are part of Pro."
   - "This Daily Mock was for Monday. Past Daily Mocks are in the Pro archive."
   - "Free includes the first mock of each Full Mock Series."
   - "Free includes 1 Sectional Test per subject."
   - "Free includes 1 Previous Year Paper per exam."
   - Each with one "See Pro" link.
2. Pro (and everyone while the switch is OFF): the "Re-attempt (practice, unranked)" button on the mock page and the
   result page.
3. Practice, 4th Topic Test of the day: "Free includes 3 Topic Tests a day. More tomorrow, or unlimited with Pro."
4. Mistake Drill note: "Drilling your latest 20 mistakes. Pro drills your whole vault."
5. /admin/access: the `FREE_LIMITS_ENABLED` switch next to the paywall switch, shown as separate. Two states: as the
   Owner (with its confirmation phrase) and **disabled for anyone else**.

### 10.7 Gates
- **New: MOCK-RULES2A (offline).**
  - A pure mirror of the decision table, both switch states, every code, every `mock_kind`.
  - **A name-logic pin:** no `-daily-` / slug / title pattern in the 2a paths (decision function, trigger, attempt
    service, schedule).
  - The archive by `daily_weekday`, IST day and window.
  - Ranking excludes `is_practice`; no coins or streak on practice.
  - The switch action is guarded by `pricing.manage`, and the page renders the switch disabled without it.
  - A static pin: no Free/Pro attempt rule outside the SQL functions.
  - The refusal codes the pages map.
- **New: MOCK-RULES2A-LIVE (CI live job, shard db).**
  - Each case runs in **one rolled-back transaction** that sets the switch ON or OFF **inside** it. Other sessions never
    see the change, so production stays OFF and the shared database is safe. That is how CI tests both states.
  - Cases:
    - Free vs Pro QA accounts; every refusal code; `is_practice` set and immutable;
    - topic-test 4th refusal; drill window 20;
    - `fn_set_free_limits_enabled` refused for a non-Owner with **no audit row**, accepted for the Owner with
      **exactly one audit row** (inside the rolled-back transaction);
    - every template has a `mock_kind`; `daily_weekday` is set if and only if the kind is `DAILY`.
  - Like every signed-in check, it runs only in CI.
- **Pins that move:** SECDEF-RATCHET and the SECDEF-total pins (+4); MOCK-RULES1-P1 (practice rows).
- **Live gates of the changed functions and tables, run locally first, one at a time** (`--pre` before the apply;
  found with grep):
  - drill: `scripts/live/test_pay1_b3.cjs`, `scripts/live/test_pay1_revoke.cjs`;
  - `access_settings`: `scripts/live/test_pay1_b2a.cjs`, `scripts/live/test_lesson_perf_b3.cjs`;
  - the attempt trigger: `scripts/live/test_pay1_b2b.cjs`, `scripts/live/test_security_hardening_167_live.cjs`, plus the
    attempt-inserting live gates `test_mock_medium_live`, `test_section_choice_group_live`, `test_pay1_b6`,
    `test_privacy1_181`, `test_content_purge_169_live` and `test_flags_live`;
  - `mock_templates`: re-grep at build for gates that insert templates; they must set `mock_kind`.
- **Offline re-runs:** PAY1-B3, DRILL1, F2-practice, MOCK-SAFETY, RESULT-SEC-1, LEADERBOARD-GATE-1, RBAC-RB (the
  permission catalogue is unchanged), then the full offline list.

### 10.8 Release
- It touches the STRICT area, the database and entitlement. The steps:
  1. backup (resilient) + one TLS check;
  2. the owner checks the backfill list;
  3. dry-run → apply → verify → ledger;
  4. push only on "release" (offline N/N);
  5. deploy + smoke;
  6. **one live dispatch**.
- The switch stays OFF at release. Under R1 (a), the only visible change at release is the practice re-attempt for
  everyone.
- At payments go-live, in one step (backlog PAYMENTS-GO-LIVE): the owner flips `FREE_LIMITS_ENABLED` and sets
  `MISTAKE_DRILLS` to FREE on /admin/access.
- **Size (estimate):** +5–15 KiB of Worker; the take page is not changed. **Watch:** the result page sits at its cap
  (144,896 B in `scripts/ci/route-js-budget.json`). The re-attempt button there may need a cap raise; it is measured at
  build time and asked before any raise.

### 10.9 Next
Waiting for the architect's 2a mockup (§10.6, 5 screens) and the owner's approval. No code before it. The migration
number is assigned at release.
