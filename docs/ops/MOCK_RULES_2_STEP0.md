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
Done: the mockup was approved (artifact 7DsxSDSRUVbR9ivmYa1JK5) and the owner said "go" on 27 Dec 2026. Migration 193.
The build is in §11.

## 11. Phase 2a build (27 Dec 2026 — owner "go"; DB apply waits for "go DB", push for "release")

Branch `feat/mock-rules-2a` (worktree `C:/cl-mock-rules-2a`, from main `f901a337`). Migration **193**
(`20261227000193_mock_rules_2a.sql`, P2 holds 192). Nothing is applied, pushed or dispatched. The switch stays **OFF**.

### 11.1 Backfill list — for the owner to check BEFORE the apply
Read-only list from the database (27 Dec 2026, after CI-DB-WAIT, SAFE-NET). The names and slugs below are read by a person
for this list only; no rule reads them. The migration sets each kind **by template id**, then stops (raises) if any
template still has no kind.

| Template id | Template (as named today) | Exam | test_type | State | Mocks | → kind (weekday) |
|---|---|---|---|---|---|---|
| `577ad1ec…` | SSC CGL Tier 1 — Full Mock Template | SSC CGL | full_length | inactive | 0 | SERIES |
| `9729284b…` | SSC CGL Daily Monday | SSC CGL | sectional | inactive | 0 | DAILY (1, Mon) |
| `d73a28ca…` | SSC CGL Daily Tuesday | SSC CGL | sectional | inactive | 0 | DAILY (2, Tue) |
| `873fda83…` | SSC CGL Daily Wednesday | SSC CGL | sectional | inactive | 0 | DAILY (3, Wed) |
| `c72cb65f…` | SSC CGL Daily Thursday | SSC CGL | sectional | inactive | 0 | DAILY (4, Thu) |
| `9b00fb48…` | SSC CGL Daily Friday | SSC CGL | sectional | inactive | 0 | DAILY (5, Fri) |
| `c013c49e…` | SSC CGL Daily Saturday | SSC CGL | sectional | inactive | 0 | DAILY (6, Sat) |
| `1b1e66d7…` | SSC CGL Daily Sunday | SSC CGL | full_length | inactive | 0 | DAILY (7, Sun) |

8 templates, 8 classified, no id in 193 that the database lacks. There is no CA10 template yet: the current-affairs quiz
writer creates it with kind `CA10` on its first insert. **This list is read again from the pre-apply backup just before
the apply; if a template was added in between, the migration stops and the list comes back to the owner.**

### 11.2 What was built
**Database (193, one migration):**
- `access_settings.free_limits_enabled boolean NOT NULL DEFAULT false`.
- `mock_templates.mock_kind` (NOT NULL, no default; DAILY / CA10 / SERIES / SECTIONAL / PYQ / OTHER) and
  `daily_weekday` (1–7, set if and only if DAILY).
- `test_attempts.is_practice boolean NOT NULL DEFAULT false`, set once by the attempt trigger; a guard trigger refuses any
  later change (`PRACTICE_LOCKED`).
- `topic_test_starts` (who started which topic test when): RLS on, no policy, service role only.
- Functions, all SECURITY INVOKER and service role only: `fn_free_limited`, `fn_mock_attempt_decision`,
  `fn_mock_attempt_decisions`, `fn_start_topic_test`.
- **The one new SECURITY DEFINER function:** `fn_set_free_limits_enabled(p_enabled boolean)`. It is callable by
  authenticated users only, and inside it `fn_is_owner()` (which includes the MFA rule) must be true, else `NOT_OWNER`
  (42501). It locks the row, and an unchanged value writes nothing. A changed value writes one `FREE_LIMITS_SET` audit
  row (actor, old, new).
- The attempt trigger (`trg_enforce_mock_attempt_lifecycle`) now asks `fn_mock_attempt_decision` at the database's own
  `now()`. A second ranked attempt → 23505. Any other refusal → 42501 with its code. It sets `is_practice`.
- `fn_generate_mistake_drill`: a Free-limited student's drill draws only from the latest 20 mistakes (`FREE_WINDOW`).
- Daily window 05:00–24:00 IST for everyone. Switch OFF = everyone is treated as Pro.

**App:** no rule reads a slug, title or `test_type` pattern any more. The daily branch, today's mocks and the weekly
schedule read `mock_kind` / `daily_weekday`.
- **Mock instructions page:** the lock messages (series first mock, sectional 1 per subject, PYQ 1 per exam, daily
  archive) come from the database's decision. After a submitted attempt it shows "View result" plus "Re-attempt
  (practice, not ranked)", or the lock message.
- **Result page:** an attempts card. The first non-practice attempt is tagged Ranked; the others get the grey Practice
  tag. Practice attempts are never ranked: the cohort, the leaderboard and the standing all skip them, and if the
  practice list cannot be read, no standing is shown (fail closed). Practice attempts earn no coins and no streak.
- **Topic tests:** "N of 3 free topic tests used today". The same topic again within 2 minutes counts once (a reload
  is not a new start). If the count cannot be read, the test does not start (fail closed).
- **Mistake drill:** the "latest 20" note for a Free-limited student; the service retries once with the latest-20 set.
- **/admin/access:** the Free limits panel. Only the owner can use it; everyone else sees it disabled. Turning ON needs
  the typed phrase "TURN ON FREE LIMITS". The checks run in three places: the page, the server action (owner check +
  phrase) and the database function.
- **Template writers** set the kind explicitly:
  - admin "create mock" and the bulk importer (full-length template) → `SERIES`;
  - the daily program → `DAILY` + the ISO weekday (an unknown day is refused);
  - the CA quiz template → `CA10`.
- **No builder change.** `fn_mock_in_full_series` stays with P2 / 2d.

### 11.3 Decisions made in the build (for the owner to see)
1. **Re-attempts appear for everyone at release.** The old trigger refused any second attempt of a non-daily mock
   (`MOCK_ALREADY_SUBMITTED`). With the switch OFF everyone is treated as Pro, so everyone gets the practice re-attempt.
   This matches the approved OFF copy. No gate pinned the old error.
2. **No silent practice attempt:** a practice attempt starts only when the student asked for it (`?reattempt=1` from the
   Re-attempt control). Otherwise a submitted mock shows its result.
3. **Topic count:** the same topic within 2 minutes counts once.
4. **Apply before deploy.** The new code reads columns that only 193 creates, so 193 is applied first. For the few
   minutes between the apply and the deploy, the OLD admin "create mock" fails (it does not send `mock_kind`). Students
   are not affected.
5. **Slug readers left as they are (follow-ups, not rules):**
   - the admin daily-program screen (it uses its own slug as the template's identity key);
   - `lib/onboarding/server.ts` (mockFacts: daily detection, onboarding text only);
   - the builder's `fn_mock_in_full_series` (P2 / 2d).
6. **The owner-positive switch test runs only in `--pre` / `--local`.** It needs a stand-in owner, so CI tests the
   refusals and both switch states inside rolled-back transactions; production stays OFF.

### 11.4 Gates
- **New offline gate MOCK-RULES2A (16/16):**
  - no name logic; explicit backfill; every writer sets the kind; gate fixtures set it;
  - the one SECDEF; the owner-only switch; practice never ranked; no coins or streak;
  - refusal codes; mockup copy; drill window;
  - 5 negative controls.
- **New live gate MOCK-RULES2A-LIVE** (dbtail shard, after SEC-HARDEN-167-LIVE, cap 180 s):
  - CI: 13 PASS lines — M-0 (OFF before), M-1 … M-10, M-OFF (OFF after), AAL2-FIXTURE.
  - `--pre` / `--local` add NC-1 … NC-6, M-10b (owner at AAL2 changes it with exactly one audit row; the same value: no
    row; owner at AAL1: refused) and M-R (rollback round trip).
  - Negative controls cover every limit, the switch (non-owner refused, no audit row) and practice-never-ranked.
- **Live runs, 27 Dec 2026** (after CI-DB-WAIT, one at a time, logs kept outside the repo):

  | Run | Result |
  |---|---|
  | MOCK-RULES2A-LIVE `--pre` | ALL PASS, 19 lines, 179 s over the hotspot |
  | MOCK-RULES2A-LIVE `--local` | ALL PASS, 20 lines, 4 s |
  | PAY1-B3 | 12 |
  | PAY1-REVOKE | 10 |
  | PAY1-B2A | 10 |
  | PAY1-B2B | 11 |
  | SEC-HARDEN-167 | 33/33 |
  | PRIVACY-181 | 27 |
  | PAY1-B6 | 20 |
  | MOCK-SAFETY | 20/20 |
  | SECTION-CHOICE-GROUP | 18/18 |
  | MOCK-MEDIUM | 19/19 |
  | FLAGS | 5 |
  | PAY1-PUBLIC-READS | 6 |
  | EXAM-INTAKE-E2 | 18 |

  - **DRILL1 could not run locally.** It needs the QA student's open mistakes from the signed-in JOURNEY e2e, which runs
    in CI only. It stopped at that precondition with 0 FAIL lines and runs in the dispatch.
  - The fixture gates ran **before** 193 (their fixtures add the kind only when the column exists). Their with-193 run is
    after "go DB" (verify step) and in the one dispatch.
- **CI layout:** dbtail is now 34.3 of its 35 pinned minutes. MOCK-RULES2A-LIVE's 30 s is an estimate until the first
  dispatch measures it. If it is much slower, the gate moves or the budget is asked.

**Security-gate changes — named for the owner's OK:**
1. **SECDEF allow-list:** +1 entry for `fn_set_free_limits_enabled(p_enabled boolean)` (class A, authenticated,
   `search_path ""`, pending 193), with its rule line. The maximums go up by exactly 1: total 161 → 162,
   client_executable_callable and A 78 → 79. The mirror gates follow the 189 precedent: ADMIN-QA-EXCLUDE, ONBOARD-1,
   ONBOARD-1-C, RBAC-179, RBAC-180, SEC-HARDEN-167, MOCK-SAFETY, MOCK-MEDIUM, SECTION-CHOICE-GROUP,
   QUESTION-SUBTOPIC-MAP, CA5-COURSES.
2. **SERVICE-ROLE-RPC-GRANTS** (`scripts/secdef/service-role-rpcs.json`): the 4 new service-role functions plus their 5
   call sites. The switch's call goes through the session client and is listed as such.
3. **SEC1B:** `setFreeLimitsAction` added to the admin-only AND owner-only lists (stricter than admin).
4. **QA-EXAM-GUARD Q-6:** one reviewed exception. The live gate writes the single `access_settings` row, only inside its
   rolled-back transactions; M-0 and M-OFF prove it is OFF before and after.
5. **QA-EXAM-GUARD Q-13** (`docs/auth/MFA_TEAM_TOKEN_AUDIT.md`): MOCK-RULES2A-LIVE added as a "converted" row (it uses
   the AAL2 helper); totals 27 / 4 / 35 / 0.
6. **RESULT-SEC-1:** stubs for the result page's new modules; the page guard checks themselves are unchanged.
7. **Ranking pins** (integrity) now pin the practice-aware lines:
   - F4-RESULT F4-08 (standing only with a readable practice list);
   - LEADERBOARD-GATE1 LB-04 (no practice list → "not enough");
   - MOCK-RULES1-P1 R-04 (rows built with the practice ids).

**Other re-pins (byte pins of files this lane had to touch):**
- ADMIN-UX-5 P-04, CYCLE-AI-PREFILL P-6, ADMIN-UX-11 U-07 and CF-IMAGES-HEALTH U-14 re-pin `app/(site)/admin/actions.ts`
  / `lib/admin/bulk-importer.ts`. The only change is the new template's `...MOCK_KIND_FIELDS("SERIES")` plus its import.
- SECTION-CHOICE-GROUP A-5 / A-6 pin the start action's `reattempt, outcome` options and the instructions page's
  re-attempt condition.
- PATTERN-INACTIVE-LIST / SECTION-CARDS load the real `lib/mocks/rules.ts` (it has no imports).
- CI-LEAN-2-DB-SHARDS: the new gate in the dbtail list, group PATTERN-QA.
- ROLLBACK-CHAIN: the 193 rollback line format.
- PINNED-GATES (EXAM-INTAKE-E2) lists 193.
- LIVE-ISOLATION evidence lines moved.

### 11.5 Sizes and screenshots
**Route JS (gzip).** Main `f901a337` and the lane `618e0409` were built in the same folder with the fixed CI key, so
the bytes compare exactly. (CI's folder differs; past lanes measured up to 29 B apart.)

| Route | Main | Lane | Change | Cap | Result |
|---|---|---|---|---|---|
| `/(site)/mock-tests/page` | 125,661 | 125,810 | +149 | (not tight) | under |
| `css:/layout` | 41,193 | 41,218 | +25 | 41,267 | under (49 B left) |
| `/(site)/mistakes/drill/page` | 137,703 | 137,716 | +13 | 137,728 | under (12 B left) |
| `/(site)/mock-tests/[id]/result/page` | 144,893 | 144,903 | +10 | 144,896 → 144,999 | 7 B over → under (96 B left) after the owner's raise (§11.7) |
| `/(site)/mock-tests/[id]/page` | 118,045 | 118,039 | −6 | (not tight) | under |

- Every other route: −1 B (noise).
- **Trimmed before measuring:** the drill note was +565 B until it was rendered on the server (the copy module had
  entered the client bundle). The result page's new slot is `children` (no new prop name in the client chunk).
- **What is left on the result page** is the attempts card's slot inside the client result view (+10 B); main itself
  has 3 B left.
- **Asked by name, NOT raised:** `/(site)/mock-tests/[id]/result/page` 141.5 → 141.6 KiB (144,896 → 144,998 B). The
  other way: the attempts card goes below the whole result view (no client change, no raise), but then it is not
  where the mockup puts it (before "Next 3 steps").
- **Worker size:** not measured locally. The push run's WORKER-SIZE probe measures it; the lane adds server code only
  (one service, one copy module, one panel).

**Server checks (local, all four modes, fresh production build, fixed CI key):**
- the 11 probes PASS: AUTH1-2B2 / 2B1 off and on, PAGE-AUTH, BRAND2 15/15, OG-IMAGE-1, RESILIENCE refuse and hang;
- SHARP-TRACE, STABLE-KEY-BUILD and FAKE-SUPABASE-FENCE-BUILD PASS; log scan 0 findings;
- the only red is ROUTE-JS-BUDGET on the result page (above).

**Screenshots vs the approved mockup (fake Supabase, made-up data, kept outside the repo).** 16 targets × phone
390 + desktop 1440, all HTTP 200, with the switch ON and OFF:
- the 4 lock messages;
- the result page ON (no re-attempt: "Re-attempts are part of Pro") and OFF (Re-attempt + Ranked / grey Practice);
- the instructions page after a submitted attempt, ON and OFF;
- "3 of 3 free topic tests used today" (ON) / the set starts (OFF);
- the drill "latest 20" note (ON only);
- the admin switch OFF / ON / the typed-confirm box (phrase typed, not submitted).

**Found and fixed from the shots:**
1. On a phone the lock message squeezed "Back to mock tests" into four lines. The footer now wraps, with the message
   full width on top.
2. The completed state's "View Completed Result" overflowed next to the lock note. It is now full width on a phone.
3. The admin panel's state line was one size larger than the lines around it.

Side effect of fix 1: on a phone, every mock's Start button now sits above "Back to mock tests" instead of beside it
(390 px was already too narrow for both). Desktop is unchanged.

### 11.6 Order from here (owner, 27 Dec 2026)
1. ~~Owner OK on the backfill list (§11.1) and the named security-gate changes (§11.4).~~ Given 27 Dec (§11.7).
2. This lane waits behind the **lesson-embed** and **CI-HYGIENE-1** pushes.
   Owner 27 Dec (accepted: the dbtail pins from real CI times with no limit raise, the 141.6 KiB cap, §11.6–11.7): the
   red nightly of 27 Dec (PASSAGE-GROUPS-P1-LIVE P-3/P-9; QA-SESSION-PROBE QS-MFASESSIONGONE-400) is fixed by push
   order 1 (the P1 gate fix) and 2 (the MFA probe race). This lane waits until their **shared dispatch is green**.
3. **"go DB"** for 193 comes **after 192 (P2)**, one database change at a time: CI-DB-WAIT → backup (resilient, 100%) →
   one TLS check → re-read the §11.1 list from the backup → dry-run → apply 193 → verify (MOCK-RULES2A-LIVE + the
   fixture gates with 193) → ledger.
4. **"release":** full offline list N/N **on a quiet machine** (no other heavy step running) → push (with the DBTAIL-HEADROOM commit) → deploy + smoke → **one** full live dispatch.
   The switch stays OFF in production. The dispatch reports MOCK-RULES2A-LIVE's real time (§11.7).

### 11.7 Owner decisions, 27 Dec 2026
- **Result-page cap:** "Raise the result-page cap to 141.6 KiB; keep the card where the mockup has it."
  `/(site)/mock-tests/[id]/result/page` 144,896 → 144,999 B (the EMAIL-OTP value that AUTH-UI-SPLIT lowered), with a
  dated note in `scripts/ci/route-js-budget.json`. ROUTE-JS-BUDGET PASS, 101 routes, 96 B left. Commit `95abcec6`.
- **Security-gate changes approved by name** (commit `2e8c476e`): SECDEF allow-list +1 for
  `fn_set_free_limits_enabled` with the 11 mirror gates, the service-role call list, the SEC1B owner-only list, the
  reviewed QA-EXAM-GUARD exception, the MFA audit row, the RESULT-SEC-1 stubs, the three ranking pins.
- **Backfill list approved** (§11.1, 8 templates set by id). It is re-read from the backup just before the apply.
- **dbtail headroom (asked for before any push, own commit `b047eec9`).** The 34.3 min was pinned planning time, not
  run time: three dbtail gates had never been measured in CI and were pinned at their caps (240 / 180 / 240 s). The
  three latest green dispatches (51924219083, 51966411936, 51990382704) show the whole dbtail job at 20.5–24.3 min of
  its 45 min timeout. Re-pinned to the largest PASS time of those runs:

  | Gate | Pinned before | Runs (s) | Pinned now |
  |---|---|---|---|
  | QUESTION-SUBTOPIC-MAP-LIVE | 240 (cap) | 96 / 84 / 73 | 96 |
  | TAXONOMY-MERGE-FK-CLASSIFIED-LIVE | 180 (cap) | 15 / 15 / 12 | 15 |
  | SEC-HARDEN-167-LIVE | 240 (cap) | 145 / 137 / 109 | 145 |

  dbtail is now **27.5 of 35 min** pinned (~30.0 min expected job of 45). No limit was raised: the per-gate caps, the
  35 min budget and the 45 min timeout are unchanged; CI-LEAN-2-DB-SHARDS 8/8 (11/11 negative controls). Raising the
  budget was not needed. It also could not be done alone: the 15 % headroom rule under the 45 min timeout stops at
  35.75 min, and a timeout change renames the job `live-gates (dbtail, 45)` that `ci-speed1-gate-pin.json` pins.
- **MOCK-RULES2A-LIVE time, recorded:** its `--pre` run took **179 s of its 180 s cap** (laptop on a hotspot, 193
  applied inside the rolled-back transaction). CI runs it after the apply, without `--pre`; it stays pinned as a 30 s
  estimate. **The first dispatch must report its real time**, and the pin (and the cap, if needed, by name) follow it.
- **Offline list after these commits (27 Dec, `3a1dc388`): 268/269.** The one failure was IMAGE-SLOTS S-03, "unresolved
  @/lib/taxonomy/normalize" while that file exists. Run alone right after, the gate passed 10/10. It is a non-security gate
  that failed once under the full list's load. The lane does not touch the files it loads. If it fails again in the
  pre-push run, it goes to the backlog under SPEED-RULES-1.

### 11.8 Rebased onto main b9037390 (28 Dec 2026, owner: "freeze lifted … build 2a in your worktree now, offline only")
- The 13 lane commits now sit on `b9037390` (16 new main commits: lesson-embed, CI-HYGIENE-1, QS-MFASESSIONGONE-400,
  ADMIN-POLISH and others). Backup of the old tip: local branch `backup/mock-rules-2a-pre-rebase-25ffe6e5`.
- **Conflicts (both sides kept):** `docs/ops/BACKLOG.md` (new entries at the top on both sides);
  `ci-speed1-gate-pin.json` (ADMIN-POLISH / CI-HYGIENE-1 gates + MOCK-RULES2A, ONBOARD-FIX-1-B-LIVE + MOCK-RULES2A-LIVE);
  `test_ci_scripts.cjs` CANON (MOCK-RULES2A-LIVE after SEC-HARDEN-167-LIVE, as before); `route-js-budget.json` note
  (the ADMIN-POLISH css note + this lane's result-page note). `test_ci_lean2_db_shards.cjs` merged cleanly: main's
  QA-SESSION-PROBE cap 180 s + this lane's DBTAIL-HEADROOM pins.
- **Root CSS, after ADMIN-POLISH (41,368 of 41,369 B):** the lane's three new classes made it 41,392 B (+23 over). Not
  raised. They were swapped for classes the root CSS already has (commit `e997be85`): the mock footer
  `flex-wrap-reverse` → `flex-col-reverse` + `sm:flex-row sm:flex-wrap`; the lock box `sm:max-w-sm` → `max-w-sm` (still
  full width on a phone); the attempts card's side column 360 px → `22rem` (352 px). Now **css:/layout 41,368 B = main
  (+0 B)**, result page 144,902 B (cap 144,999), drill 137,715 B, `/mock-tests/[id]` 118,038 B.
- **New security-gate classification, named for the owner's OK** (commit `7d015805`): CI-HYGIENE-1's
  `scripts/live/gate-classes.json` must list every live gate (GATE-LOG-ALWAYS G-8). MOCK-RULES2A-LIVE is listed as
  **security** (owner-only switch with MFA, the new SECDEF, entitlement, the immutable practice flag): a non-zero exit
  = stop and ask, never retried. Unlisted gates were already treated as security, so nothing behaves differently.
  Security 49 → 50.
- **Checks on the rebased lane (no DB):** tsc 0; server checks, all 4 modes, fixed CI key: every probe PASS,
  ROUTE-JS-BUDGET PASS (101 routes); screenshots re-taken on the fixture build, 32/32 HTTP 200 (phone footer unchanged:
  the lock message full width above "Back to mock tests"); **offline list 275/275 on a quiet machine** (`7d015805`).
  The first full run was 274/275 (G-8 above).
- Still waiting: 192 (PASSAGE-GROUPS) applied and verified → the full DB sequence for 193 on "go DB". The switch stays
  OFF. MOCK-RULES2A-LIVE has not run against the live DB since the rebase (no DB work allowed now); it runs in the DB
  sequence.

### 11.9 Owner, 28 Dec 2026 — approvals and the 193 window (#199)
- **Approved:** MOCK-RULES2A-LIVE classified as security (`7d015805`); the attempts card's side column at 352 px
  (`22rem`, `e997be85`).
- **Next, in order:**
  1. Wait until PASSAGE-GROUPS P2a + 192 is applied, verified and pushed.
  2. Rebase onto that main. 192 changes the mock builder, and the root CSS cap becomes 41,472 B. Then offline N/N,
     server checks (all 4 modes) and a "ready for 193" report.
  3. **The 193 window, all in ONE window:**
     1. CI-DB-WAIT.
     2. Backup, verified 100%.
     3. One TLS check.
     4. `--pre` of every gate that touches the changed functions, including MOCK-RULES2A-LIVE. Report its real time; if
        it is **over its 180 s cap, STOP and report** (never raise it in the lane).
     5. Dry run.
     6. **Owner "go DB"**, then apply 193.
     7. Verify.
     8. Regenerate the types.
     9. Offline N/N.
     10. Push on the owner's **"release"**.
     11. Deploy.
     12. **One** full dispatch.
- `free_limits_enabled` stays OFF in production.
- Heavy jobs follow HEAVY-LOCK: at most 2 slots on the machine, counted across all lanes, before any build, offline
  list or screenshot run.

### 11.10 The 193 window up to the stop (28 Dec 2026, owner away: "prepare up to and including the dry run; any failure → STOP")
- **Rebased onto main 93366684** (P2a + 192; its dispatch 52294697159 GREEN). 16 lane commits; old tip kept as
  `backup/mock-rules-2a-pre-rebase-c571fe74`; `.next` deleted (#156).
  - Conflicts, both sides kept: `_qa-mock.cjs` years (P2A 2072, MOCK-RULES2A 2055), gate-pin list, CI CANON,
    CI-LEAN-2 order + conflict group, LIVE-ISOLATION evidence line (`_qa-mock.cjs:103`), EXAM-INTAKE-E2 L-0a (192 + 193).
  - The result-page cap commit dropped out: P2a's approved cap (146,432 B) is above it.
  - dbtail pins: P2A 60 s + this lane's re-pins → 28.5 of 35 min (CI-LEAN-2 8/8).
  - 192 and 193 create or replace no common function or table (checked), so 193 cannot undo 192.
- **Found and fixed (commit `8280fcc5`, named for the owner's OK):** P2a's `scripts/db/test-passage-groups-p2a-local.cjs`
  inserts a template without `mock_kind`. That would fail once 193 is applied. It now uses `_mock-kind.cjs`.
  MOCK-RULES2A K-04 searched only `scripts/` and `scripts/live/`. It now also searches `scripts/db/` and `scripts/e2e/`;
  the negative control (the old insert) fails it. No database function inserts templates; all four app writers name the
  kind.
- **DESIGN-V2-LEDGER after the rebase (commit `064220a6`):** M4default 566 > 563. Swapped `rounded-xl` → `rounded-control`
  (12 px) and `rounded-md` → `rounded-badge` (6 px): the same sizes, both classes already in the root CSS.
- **Checks on `064220a6`, each under a HEAVY-LOCK slot:**
  - server checks, all 4 modes: 14/14 PASS, log scan 0;
  - ROUTE-JS-BUDGET PASS (root CSS 40.4 KiB, under the 41,472 B cap);
  - tsc 0;
  - **offline list 279/279**.
- **Window:**
  - CI-DB-WAIT clear 13:57:38Z.
  - **Backup** `pre-193-2026-12-28T13-57-38-resilient`: 205 tables, 35,697 rows, manifest verified 100 %, own orphans 0.
  - **Backfill list re-read from that backup:** 8 templates, all 8 named in 193, 0 missing, 0 extra; all inactive,
    0 mocks. Identical to §11.1.
  - **TLS** 4/4 public roots (GitHub, Vercel: ISRG Root X1; Cloudflare, Supabase: GlobalSign Root CA). Two trial runs
    of the new check script came first; the second showed the same 4/4.
- **`--pre` round** (`scripts/live/run-live-local.cjs`, one gate at a time, CI-DB-WAIT before each; logs
  `~/cl-gate-logs/2026-12-28/01…10`):

  | # | Gate | Result |
  |---|---|---|
  | 1 | MOCK-RULES2A-LIVE `--pre` | PASS, **45 s of its 180 s cap** (the real time; 179 s on 27 Dec was over the hotspot) |
  | 2 | SECDEF-RATCHET | PASS |
  | 3 | RLS | PASS |
  | 4 | EXAM-LOGO-1-LIVE | PASS |
  | 5 | PUBLISH-CONFIRM-LIVE | PASS |
  | 6 | PAY1-B6-LIVE | PASS |
  | 7 | RBAC-SWITCH-LIVE | PASS |
  | 8 | SINGLE-SOURCE-LIVE | PASS |
  | 9 | PAY1-B1-LIVE | PASS |
  | 10 | **SERVICE-ROLE-RPC-GRANTS-LIVE** | **FAIL L-1 → STOP** (security gate, no retry) |

  - **Cause (from the masked log, not re-run):** L-1 compares every `.rpc()` in the code with production's catalogue. The
    lane's `services/mock-rules.service.ts` calls the four service-role functions that 193 creates:
    `fn_mock_attempt_decision`, `fn_mock_attempt_decisions`, `fn_free_limited`, `fn_start_topic_test`. They are
    "MISSING (not in public)" because 193 is not applied. L-2 (negative control) PASS. Not a grants fault; the gate has
    no pending-migration mode. In the 190 window this gate ran on **main's** code before the apply ("main's own code:
    QBKEY1 14/14 and SERVICE-ROLE-RPC-GRANTS-LIVE 4/4").
  - **Not run (stopped):** SEC-HARDEN-167-LIVE, PAY1-REVOKE-LIVE, EXAM-INTAKE-E2-LIVE, QBKEY1, QF1-DB, MOCK-MEDIUM-LIVE,
    MOCK-SAFETY-LIVE, SECTION-CHOICE-GROUP-LIVE, PRIVACY-181-LIVE, PAY1-B3-LIVE, PAY1-B2A-LIVE, PAY1-B2B-LIVE,
    PAY1-PUBLIC-READS-LIVE, PASSAGE-GROUPS-P2A-LIVE, PASSAGE-GROUPS-P1-LIVE; **no dry run**. Nothing applied or pushed;
    `free_limits_enabled` stays OFF.
- **The owner decides:**
  - **(A, recommended):** as in the 190 window, run SERVICE-ROLE-RPC-GRANTS-LIVE before the apply on main's code
    (93366684), and the lane's version after the apply (it must then pass with the four functions present); then the
    15 remaining gates and the dry run.
  - **(B):** a pending-migration list for the gate (a security-gate change, named OK first).
  - The runner refuses this gate again in this folder until `--owner-ok-retry`.

### 11.11 Writers of mock_templates in main's code (owner check before "go DB", #199) — 28 Dec 2026: STOP
Main = **1c519f47** (ADMIN-POLISH-2 on top of 93366684; its push CI was running at 15:12Z). 193 adds
`mock_kind` **NOT NULL, no default**. Its backfill covers only the 8 existing rows, so every **insert** that leaves the
column out fails with 23502 (not-null violation). Updates and deletes are not affected.

| Writer on main | Kind | After 193 |
|---|---|---|
| `app/(site)/admin/actions.ts:1142` createMockTestAction | insert, no `mock_kind` | **FAILS** |
| `lib/admin/bulk-importer.ts:182` (new mock test → template) | insert, no `mock_kind` | **FAILS** |
| `services/admin.service.ts:1131` (daily template save) | insert, no `mock_kind` | **FAILS** |
| `services/current-affairs-daily-quiz.service.ts:409` (admin CA quiz generate) | insert, no `mock_kind` | **FAILS** |
| `services/admin.service.ts:1118 / 1366 / 1392`, `actions.ts:349` | update is_active etc. / delete | OK |
| `169` `fn_content_purge…` line 308 | update is_active | OK |
| other DB functions / triggers | none insert or update mock_templates | — |
| CI (ci-gates.yml, also the 21:00Z nightly): `_qa-mock.cjs` (used by E2E `_e2e-fixture-mock.cjs` and live gates), MOCK-MEDIUM-LIVE, MOCK-SAFETY-LIVE, PAY1-B6-LIVE, PRIVACY-181-LIVE, SECTION-CHOICE-GROUP-LIVE, SEC-HARDEN-167-LIVE, PASSAGE-GROUPS-P2A-LIVE | insert, no `mock_kind` on main (the lane's copies all set it) | **FAIL** |

Result: from the apply until the lane's code is deployed, the four admin "create" paths on production fail. Any CI run on
main's code also goes red: a push run, a dispatch, or the 21:00Z nightly. Per the owner's rule this is a STOP. Nothing
was run on the database for this check; it is a read of `origin/main`. Not yet done: the rebase onto 1c519f47, gate 10
on main's code, gates 11–25, and the dry run.

Ways out, for the owner (none built):
- **(1) A temporary default in 193:** `DEFAULT 'OTHER'`, plus `daily_weekday` left NULL (OTHER satisfies the CHECK).
  Main's inserts then work. A later migration drops the default after the lane's code is on production. Cost: a
  main-code insert in that gap gets OTHER (never ranked as DAILY/SECTIONAL), and the code on main and in the lane must
  not depend on the default. This edits the not-yet-applied 193 (allowed) and re-runs MOCK-RULES2A-LIVE `--pre` and
  the offline list.
- **(2) Keep "no default" and close the gap:** apply 193, then push and deploy straight away, with admins told not to
  create templates or mock tests in that window (about 10–15 min). CI on main's code must not run in that gap, so the
  push must follow the apply. A push run of the old main that is still running at apply time goes red.
- **(3) Two steps:** ship the app code first (it names the kind only where the column exists?). Not possible as built:
  the lane's writers send `mock_kind` unconditionally, so on a database without 193 they fail (PGRST204).

### 11.12 Option 1 (temporary DEFAULT 'OTHER') and the window up to the dry run — 28 Dec 2026: READY FOR "go DB"
Owner, 28 Dec: option A for gate 10; 8280fcc5 approved exactly; option 1; "re-run MOCK-RULES2A-LIVE --pre, rebase onto
1c519f47, offline N/N, gate 10 on main's code, gates 11–25, dry run, writer proof".

- **193 change (commit `be3a9603` after the rebase; was 6e2c2992):**
  - `mock_kind` is still added with no inline default;
  - backfilled by id (the same 8 as §11.1); still stops on any NULL;
  - then `SET NOT NULL` and **`SET DEFAULT 'OTHER'`**, with comments marking it temporary;
  - the rollback drops the default before it drops the column.
- **Gate changes in the same commit, named for the owner's OK (#175):**
  - **MOCK-RULES2A-LIVE M-1:** the `mock_kind` column default is expected as `'OTHER'::text` (was NULL). This is the
    only change to the security gate.
  - MOCK-RULES2A K-02: exactly one `SET DEFAULT 'OTHER'`, after the NULL check and after `SET NOT NULL`; no inline
    default; the rollback drops it.
  - K-02 negative controls (inline default, default before the check, another value, no default): all four fail, as
    they should.
- **MOCK-RULES2A-LIVE `--pre`** (lane 6e2c2992): ALL PASS, **52 s of its 180 s cap**. M-1 sees the default; M-R shows
  the rollback restores the old bodies byte-exactly and drops every 193 object. The log says "attempt 2" because it was
  today's second run of this gate (the first was 13:59); there was no retry.
- **Rebased onto main 1c519f47** (ADMIN-POLISH-2): 21 commits; none of ADMIN-POLISH-2's 8 files overlap the lane, so
  there were no conflicts. Old tip kept as `backup/mock-rules-2a-pre-rebase-6e2c2992`. `.next` deleted.
- **Checks on `be3a9603`, each under a HEAVY-LOCK slot:**
  - tsc 0;
  - server checks, all 4 modes: 14/14, log scan 0;
  - ROUTE-JS-BUDGET PASS (root CSS 40.4 KiB);
  - **offline list 279/279**.
- **Gate 10, SERVICE-ROLE-RPC-GRANTS-LIVE, on main's code** (a detached worktree of 1c519f47, removed afterwards;
  `--owner-ok-retry` used once, as approved): PASS in 27 s. L-1 checked 93 functions, 0 denied; the L-2 negative
  control fired. The lane's version runs after the apply.
- **Gates 11–25 `--pre`, one at a time, each after a CI-DB-WAIT; all on attempt 1, 0 FAIL lines:**

  | Gate | Time | Gate | Time |
  |---|---|---|---|
  | SEC-HARDEN-167-LIVE | 47 s | PRIVACY-181-LIVE | 35 s |
  | PAY1-REVOKE-LIVE | 39 s | PAY1-B3-LIVE | 28 s |
  | EXAM-INTAKE-E2-LIVE | 23 s | PAY1-B2A-LIVE | 28 s |
  | QBKEY1 | 52 s | PAY1-B2B-LIVE | 12 s |
  | QF1-DB | 32 s | PAY1-PUBLIC-READS-LIVE | 8 s |
  | MOCK-MEDIUM-LIVE | 56 s | PASSAGE-GROUPS-P2A-LIVE | 20 s |
  | MOCK-SAFETY-LIVE | 15 s | PASSAGE-GROUPS-P1-LIVE | 17 s |
  | SECTION-CHOICE-GROUP-LIVE | 29 s | | |

  Gates 1–9 from §11.10 stand (owner). Logs: `~/cl-gate-logs/2026-12-28/`.
- **Writer proof** (scratchpad `writers-proof.cjs`): ONE rolled-back transaction on production. It runs main's
  `_qa-mock.cjs` (loaded from `origin/main` 1c519f47) and main's four admin insert payloads (copied from main, run as
  service_role) **before** and **after** 193's SQL. 193's SQL applied in about 85 ms inside the transaction; nothing
  was committed.

  | Writer (main) | Before 193 | After 193 |
  |---|---|---|
  | `_qa-mock` qaFixtureMock | ok | ok |
  | `admin/actions.ts:1142` | ok | ok |
  | `bulk-importer.ts:182` | ok | ok |
  | `admin.service.ts:1131` | ok | ok |
  | `current-affairs-daily-quiz.service.ts:409` | **23503** `mock_templates_exam_cycle_id_fkey` | the same 23503 |

  - The four templates inserted without a kind read back as `mock_kind` OTHER, `daily_weekday` NULL.
  - The quiz writer is **already broken on production**: it puts the exam id into the cycle and pattern columns. 193
    does not change that. Backlog **CA-QUIZ-TEMPLATE-FK**; not changed in 2a.
- **Dry run:** `20261227000193_mock_rules_2a.sql` (sha256 b642c415…) **DRY-RUN OK (rolled back) in 601 ms**, after a
  CI-DB-WAIT at 15:42:52Z.
- **Backlog:** MOCK-KIND-DEFAULT-DROP added (not now; its own DB window; count the templates that got OTHER in the gap
  after the release, expected 0); CA-QUIZ-TEMPLATE-FK added.
- **At "go DB" (one window, before the 21:00Z nightly):**
  1. CI-DB-WAIT.
  2. A **fresh** backup (the runner needs one younger than 60 min), verified 100 %.
  3. Re-read the backfill list from that backup.
  4. TLS check.
  5. Apply 193, verify (REAL-ROLE), ledger, types.
  6. Gates after the apply, including the lane's SERVICE-ROLE-RPC-GRANTS-LIVE (the 4 functions now present).
  7. Offline N/N.
  8. Push on "release", deploy, one dispatch.
  9. Count the templates that got OTHER from the default.
- Nothing applied, nothing pushed; `free_limits_enabled` stays OFF.

### 11.13 193 APPLIED — 28 Dec 2026 (owner "go DB"; M-1 change approved exactly, #175) — STOP for "release"
- CI-DB-WAIT clear 16:38:09Z.
- **Backup** `pre-193-apply-2026-12-28T16-38-09-resilient`: 205 tables, 35,697 rows, manifest verified 100 %, own
  orphans 0.
- **Backfill list re-read from that backup:** 8 templates, all named in 193, 0 missing, 0 extra.
- **TLS** 4/4 public roots.
- **Catalogue before (read-only):** public SECURITY DEFINER 161, public functions 394; none of 193's columns or new
  functions; 8 templates; no ledger row.
- **APPLIED 16:40:13Z** through `scripts/db/apply-migration.cjs`: sha256 b642c415…, 247 ms, ledger row APPLIED at
  16:40:14.882Z. The runner checked the backup.
- **Verify (read-only catalogue, then REAL-ROLE probes in rolled-back transactions):**
  - Public SECURITY DEFINER 161 → **162** (exactly +1: `fn_set_free_limits_enabled`); public functions 394 → 400 (+6).
  - `fn_free_limited`, `fn_mock_attempt_decision`, `fn_mock_attempt_decisions`, `fn_start_topic_test`: INVOKER,
    `search_path=""`, EXECUTE service_role only. `fn_set_free_limits_enabled`: DEFINER, `search_path=""`, EXECUTE
    authenticated, not anon. `fn_test_attempts_practice_lock`: trigger only.
  - `fn_generate_mistake_drill` and `trg_enforce_mock_attempt_lifecycle`: new bodies; DEFINER flag, search_path and
    grants unchanged from before.
  - Trigger `trg_test_attempts_practice_lock` added (5 triggers on test_attempts).
  - Columns:
    - `mock_kind` NOT NULL, default `'OTHER'::text`;
    - `daily_weekday` nullable;
    - `is_practice` NOT NULL, default false;
    - `free_limits_enabled` NOT NULL, default false.
  - Both CHECK constraints present. `topic_test_starts`: RLS on, 0 policies.
  - Templates: DAILY with weekdays 1–7 (one each) + 1 SERIES = the 8 listed. **`free_limits_enabled` = false (OFF).**
    `test_attempts`: 0 rows.
  - Roles:
    - service_role: `fn_free_limited` → false; `fn_mock_attempt_decisions` → ok;
    - authenticated and anon: `fn_free_limited` → 42501;
    - anon `fn_set_free_limits_enabled` → 42501; authenticated non-owner → `NOT_OWNER`;
    - anon and authenticated `select topic_test_starts` → 42501.
- **Types** (`npm run db:types`, ref lock OK): +57 lines. TYPES-1 T-01 (types = live) PASS, 9/9.
  - The TYPES-1:C-MOCK-RULES-193 quarantine stays for now; a follow-up types the reads and removes it.
  - TYPES1-CLOSE X-1 cannot run on Windows (ENAMETOOLONG, backlog TYPES1-CLOSE-WINDOWS); the CI dispatch runs it.
- **SECDEF allow-list:** the `pending_migration` marker removed (commit `43c64cfd`).
- **Post-apply gates on the lane's code (43c64cfd), one at a time, each after a CI-DB-WAIT: 25/25 PASS, 0 FAIL
  lines.** The logs' attempt numbers count today's runs of each gate; there were no retries.
  - **MOCK-RULES2A-LIVE (applied mode): ALL PASS in 30 s.** M-0: OFF in the database. M-2: 8 templates, the listed
    kinds.
  - **Gate 10 SERVICE-ROLE-RPC-GRANTS-LIVE on the lane's code: PASS.** L-1 checked 97 functions (93 + the 4 from 193),
    0 denied. 199 `.rpc` calls in 84 files.
  - Also passed: SECDEF-RATCHET 8/8, RLS, EXAM-LOGO-1, PUBLISH-CONFIRM, PAY1-B6, RBAC-SWITCH, SINGLE-SOURCE, PAY1-B1,
    SEC-HARDEN-167, PAY1-REVOKE, EXAM-INTAKE-E2, QBKEY1, QF1-DB, MOCK-MEDIUM, MOCK-SAFETY, SECTION-CHOICE-GROUP,
    PRIVACY-181, PAY1-B3, PAY1-B2A, PAY1-B2B, PAY1-PUBLIC-READS, PASSAGE-GROUPS-P2A, PASSAGE-GROUPS-P1.
- **SECDEF count report:**

  | Count | Before | After |
  |---|---|---|
  | Public SECURITY DEFINER (live) | 161 | **162** |
  | Allow-list max total | — | 162 (live = max) |
  | client_executable_callable | — | 79 |
  | anon_or_public | — | 11 (unchanged) |
  | Class A | — | 79 |
  | Class C | — | 0 |
  | B-trigger | — | 19 |
  | B-service | — | 51 |
  | B-internal | — | 1 |

  SR-5: every count equals its max exactly. The +1 is the reviewed `fn_set_free_limits_enabled` (class A, client
  authenticated).
- **Gap watch:** from 16:40:13Z until the deploy, production runs main's code, which does not name the kind. A template
  created in that gap gets OTHER. The count is reported after the release (expected 0).
- **Rollback ready:** `docs/database/rollback/193_rollback.sql`, proved by M-R in `--pre`. It is refused while the
  switch is ON. Deploy the pre-193 code first.
- **Next, on "release":**
  1. Offline N/N.
  2. Push.
  3. Deploy and verify.
  4. One dispatch (MOCK-RULES2A-LIVE in CI; report its real time).
  5. The OTHER-by-default count.

### 11.14 Release — 28 Dec 2026: pushed, deploy BLOCKED by WORKER-SIZE-RATCHET (STOP)
- **Pushed** on the owner's "release": main 1c519f47 → **33f0fa0f** (fast-forward; offline 279/279 on this tip; no run
  queued). Push CI run 52346341559: **success**.
- **Deploy run 52349614098: FAILED, attempt 1**, at "Worker size per bucket within its pin (WORKER-SIZE-RATCHET —
  blocks)". `server-chunks` 4843 KiB > pin 4611 KiB + slack → 4842. The previous deploy (1c519f47, run 52326500050)
  had 4811 KiB, so this lane adds **+32 KiB** to a bucket that had 31 KiB of room. The other buckets are within their
  pins. The total is 18,548 KiB of the 22,528 KiB cap.
- **Production** still serves 1c519f4 (`/api/health`, anonymous). The database has 193, and main's old writers keep
  working through the temporary default. **OTHER-by-default count** 16:40:13Z → 17:43:47Z: **0**; no template created
  since the apply. The 21:00Z nightly runs main 33f0fa0f (the lane's code) against the 193 database, which is the
  tested combination.
- **The owner decides:**
  - (a) raise the `server-chunks` pin 4611 → 4843 (the CI-measured value) with a `raises` entry for "MOCK-RULES 2a, this
    lane only", then push it and redeploy;
  - (b) trim at least 1 KiB of the lane's server code first. That is a code change, so the offline list and server
    checks run again.
  - Either way, then: deploy verified, one dispatch, the OTHER count up to the deploy.
- **Owner, 28 Dec (#175): (a) approved.** The `server-chunks` pin goes from 4611 to **4843 KiB**, with a `raises` entry
  for "MOCK-RULES 2a" only (+32 KiB Free/Pro server code); slack unchanged; nothing else. Backlog
  **WORKER-SIZE-PREPUSH** added. WORKER-SIZE-TRIM 6/6; ratchet self-test OK (11 cases).

### 11.15 Released and proven — 28/29 Dec 2026: main + production c0ab0885, dispatch GREEN

- **Pin raise released.** 9ec3c316 was pushed at 18:16Z; push CI 52356094265 green; deploy 52359837999 green on attempt 1.
  WORKER-SIZE was 18,548 KiB, and the ratchet passed with server-chunks at 4843.
- **OTHER from the default:** 0 templates between the apply (16:40:13Z) and the deploy (18:44:57Z).
- **First dispatch, 52361271449: red on one gate.** MOCK-RULES2A-LIVE hit its 180 s cap (exit 124) after 10 of 13 checks,
  with 0 FAIL lines. The 180 s cap came from a 30 s local estimate. A read-only check afterwards found nothing left
  behind: switch false, 0 cycle-2055 rows, 0 AAL2 fixture rows, 0 sessions stuck in a transaction. Every other gate passed.
- **MR2A-CAP-360 (owner, #175).** The cap went from 180 s to 360 s, with the matching dbtail pin (MEASURED 30 → 360,
  CAPS_PINNED 180 → 360). The gate now prints `DIAG MR2A-TIME` lines (step id + seconds only), which run-quiet shows
  for a failed or timed-out gate. Commit c0ab0885: offline 279/279; pushed 20:22Z; push CI 52378189613 green;
  deploy 52381458850 green. Production c0ab088 is healthy.
- **Correction, 29 Dec 04:40Z: the 28 Dec 21:00Z nightly was late, not dropped.** It ran as run 52440052900 at
  03:19:42Z (6 h 20 min late), on c0ab0885. It skipped its live gates by design (NIGHTLY-SKIP, after dispatch 52433021620)
  and ended green. account-erase was also 6 h 23 min late; payments-reconcile and payments-emails really did lose slots.
  The check below, made at 01:58Z, stands as written.
- **The 28 Dec 21:00Z nightly had not run by 01:58Z** (first read as "GitHub dropped it").
  - ci-gates.yml's `on:` block is identical to b9037390, the commit of the last nightly that ran (52194891757).
  - The nightly skip (OPS-LEAN-1 B1 / NIGHTLY-AS-DISPATCH) is a step inside a run, so a skipped nightly still shows as
    a run. There was none.
  - `workflow_run` exists only in cloudflare-deploy.yml, where it listens for ci-gates. It cannot stop a ci-gates schedule.
  - Other scheduled workflows also missed their slots in the same window: account-erase (21:30Z daily, last run
    28 Dec 01:27Z), payments-reconcile (every 15 min, 0 runs from 14:52Z to 00:06Z), payments-emails (hourly, 0 runs
    from 18:53Z to 02:18Z).
- **Dispatch 52433021620 on c0ab0885 (live=true, admin_mfa=true): GREEN.** All 13 jobs that ran passed; check-claims and
  nightly-alert were skipped as designed. **MOCK-RULES2A-LIVE: PASS 13/13 in 228 s** (real CI time).
  - Warn counts on passing gates match dispatch 52361271449. The exception is QA-SESSION-PROBE, which shows warns=1
    in 3 shards instead of 1; these are the known probe warnings.
- **Proposed final cap (owner to decide):** 345 s (about 1.5 × 228), with the dbtail pin MEASURED 228. That puts dbtail
  at about 32.3 of its 35 minutes.
