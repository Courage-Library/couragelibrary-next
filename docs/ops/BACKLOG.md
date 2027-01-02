# Backlog — logged items awaiting a phase

Each item has an owner condition. It is not started until the architect schedules it.

## HI-LEARN-INDEX-404 (owner, 2027-01-02 — from UI-4 LEARN): /hi/learn (the index) answers 404 (OPEN; LOW — nothing links to it)

Production (main a2eadf0b) answers 404 for https://couragelibrary.in/hi/learn: only app/(site)/hi/learn/[...path] exists,
there is no index page or redirect for the bare /hi/learn. Not caused by UI-4 (no index page on main before it either).
**Read-only check, 2 Jan 2027: unlinked.** No link in the code points to the index: every Hindi Learn link is built as
`/hi/learn/<lesson path>` (lib/learn/paths.ts learnHref, lib/learning/learn-index.ts:119, services/learning/course.service.ts:122);
the two bare mentions are not links (app/(site)/admin/lessons/actions.ts:47 revalidatePath, lib/nav/student-nav.ts:131
active-tab match). The production sitemap (120 URLs) has no /hi/learn entry, and /hi, / and /learn link no /hi/learn.
**The task:** make /hi/learn land somewhere useful — a 308 to /learn (the Learn tab serves both languages; lessons carry
their own EN · हिं switch) or a Hindi index, the owner's pick. **Done when** /hi/learn no longer answers 404, with a gate.
Priority goes up to "fix soon" if a link, sitemap entry or hreflang ever points to it.

## SITEMAP-HI-LESSONS (owner, 2027-01-02 — from UI-4 LEARN / HI-LEARN-INDEX-404): the production sitemap has no /hi/learn/... lesson URLs (OPEN; SEO)

The production sitemap lists no /hi/learn/<lesson path> URL. **The task:** check whether published Hindi lessons exist; if
yes, they are missing from the sitemap (SEO) — add them (the sitemap source and its gate). If none exist, record that and
close.

## FIXTURE-MEMLOCK-500 (owner, UI-CSS-MAP-WEIGHT, 2027-01-02): Memory Lock session is HTTP 500 under the fixture only (OPEN, for UI-6)

- **What:** in an EXAM_UX_FIXTURE build against the fake Supabase (student data set), `/memory-lock/session` answers 500
  (same on unmodified main 40c7f1fe). Server log: `RangeError: Invalid time value` at `istDay()`
  (lib/memory-lock/scheduler.ts), called from `loadMemoryLock()` (lib/memory-lock/server.ts) for each vault row's `ml_due_at`.
- **Cause: fixture-only, not a production error.** The fake's `user_mistake_vault` rows
  (scripts/fixtures/fake-supabase/data/student.cjs) have no `ml_due_at` / `ml_state` / `ml_lapses`, so `istDay(undefined)`
  throws. In the database `ml_due_at` is NOT NULL with a default (migration 095 backfills, then sets NOT NULL), so a real row
  always has it.
- **Why the overview page does not show it:** `/memory-lock` calls `accessState("FEATURE", "MEMORY_LOCK")` first; the fake
  does not model `fn_access_allowed`, so the page stops at the "could not check" state and never reaches `loadMemoryLock()`.
  The session page has no such check (it relies on `fn_memory_lock_servable_ids` and the answer RPC refusing).
- **Fix (UI-6, fixture data only):** give the fixture vault rows `ml_state`, `ml_due_at` (some due today, some later) and
  `ml_lapses`, and model `fn_access_allowed` (allowed) in the student data set, so both Memory Lock pages render real states
  for UI-6's screenshots. No app change needed. Optional, owner's call: whether the session page should also run the
  MEMORY_LOCK access check the overview runs.

## LESSON-ROUTE-HEADROOM (owner, 2027-01-02 — from UI-4 LEARN): the lesson route has ~26 B of first-load JS left; the next lesson-page change needs a headroom lane first (DONE 2 Jan 2027 — resolved by ROUTE-HEADROOM-1)

**DONE (owner, 2 Jan 2027):** ROUTE-HEADROOM-1 (main 7f224e77) drew the lesson page icons on the server and passed the
lesson actions as props; with UI-4 on top the lesson route measures 110,291 / 111,104 B on a real build (813 B room).
Any cap cut belongs to ROUTE-HEADROOM-1's proposal.

UI-4 measured /learn/[...path] and /hi/learn/[...path] against their ROUTE-JS-BUDGET cap of 111,104 B (gzip, caps only go
down). Its reader restyle fits only as a plain stylesheet scoped under [data-master-lesson] (a CSS Module's class-name
map shipped as client JS put the page 868 B over; see UI-CSS-MAP-WEIGHT). **The task:** before any further lesson-page
change, a lane like EXAMS-ROUTE-HEADROOM that wins back real bytes on this route (the client islands in
lesson-reader-client.tsx / lesson-complete.tsx / lesson-quick-check, shared chunks, the lucide Icon base pulled into the
page chunk) without raising the cap. **Done when** the route has enough headroom for the next planned change, measured
on a real build, and the cap is lowered to the new size.


## LEARN-FREE-ENFORCE (owner, 2027-01-01 — from UI-4 LEARN Step 0, D13): every lesson stays free; an admin must not be able to put a lesson behind PRO (OPEN; own lane)

Decision 118 (LEARN_CANONICAL.md, owner 11 Dec 2026): all lessons are free for everyone; Pro adds only the guided path
and never locks a lesson. Today the Learn tab already never locks (gate LEARN-CANONICAL-L2 L2-02), but the lesson page
still asks the central access check (`accessMany("LESSON")`, PAY-1 B3, services/learning/master-lesson.service.ts) and
renders the outline + "This lesson is part of Courage Library PRO" when the answer is PRO. The admin access screen
(app/(site)/admin/access/access-policy-panel.tsx + actions.ts) still offers the kind LESSON, and the PAY-1 SQL
(migrations 141 / 143 / 147: access policies, answer and lesson guards, `fn_access_allowed_many`) can answer PRO for a
lesson. UI-4 leaves this path untouched (owner D13).
**The task:** make "a lesson is PRO" impossible, either by blocking it in admin (no LESSON kind / no PRO tier for lessons
in the panel and its server action, refused server-side) or by ignoring it on lessons (the lesson answer is always FREE),
or both. Check whether a COURSE or TOPIC rule can lock a lesson indirectly and close that too. RESIL-ACCESS R16 stays:
an access check that did not answer is still "unknown", never Pro. Add a gate (offline; plus the live one if SQL
changes) that fails when any lesson can be answered PRO, with negative controls.
**Scope note:** access / payments / security → if the database side changes: backup, TLS check, dry run, apply, ledger,
and ONE live dispatch after the push (SPEED-RULES-1). **Done when** no admin path can make a lesson PRO, the lesson
page can never show the Pro panel, and the gate pins it.

## EXAMS-ROUTE-HEADROOM (owner, UI-1 TODAY, 2027-01-01): /(site)/exams/[slug] has 14 B left (RELEASED 2027-01-02 as ROUTE-HEADROOM-1)

- **RELEASED 2 Jan 2027 (ROUTE-HEADROOM-1, owner D1–D4 + gate named OK #175):** main+prod 7f224e77 (push CI 53286556345,
  `cloudflare-deploy` 53288878141 attempt 1, staged + post-promotion smokes passed; prepush 53285686954), no dispatch. The
  exam page no longer ships the class merger (the server computes the pill classes), the lesson page draws its icons on the
  server (`components/icons/server-lucide.ts`, server components only) and passes its 3 lesson actions to the islands as
  props. Server-check build of 7f224e77: `/(site)/exams/[slug]/page` 124,397 → 115,038 B (9,378 B left); the lesson route
  (`/learn/[...path]`, `/hi/learn/[...path]`) 111,080 → 110,266 B (838 B left). No cap changed; screenshots 360 + 1440 of
  both routes identical (one noise pixel that the unchanged base also shows). Gates: ROUTE-HEADROOM-1 (RH-1–RH-7),
  UI-ICONS-1 IC-10. `LessonStatusIcon` / `STATUS_TEXT` now live in `components/learning/lesson-status.tsx`. Cap cuts
  DEFERRED (owner): see ANSWER-CSS-PLAIN.

- **Why:** ROUTE-JS-BUDGET after UI-1: `/(site)/exams/[slug]/page` is 124,402 B of its 124,416 B cap (14 B left). Any shared
  lazy chunk adds its map entry to the webpack runtime every route loads (UI-1's drawer-facts chunk: +21 B) and tips this
  route over, so it blocks every such change. UI-1 shipped the avatar drawer WITHOUT its live facts for this reason (owner
  accepted).
- **Fix (separate lane):** trim the route's own first-load JS, or ONE deliberate cap raise with the owner's OK. Measure with a
  real `npm ci` build (a node_modules junction inflates gzip by about 800 B per route).
- **Unblocks:** the drawer's live facts (streak and Memory Lock chips, "N due", "Today", the exam name), kept on local branch
  `ui-1-drawer-facts` (b0021499); re-apply them in their own lane once the headroom exists.

## EXAM-AVAILABILITY-MIGRATE (owner D8, UI-1 TODAY, 2027-01-01): one source for "exam live / has mocks / CA live" (OPEN)

- **Why:** audit #7 (student UI audit, 31 Dec 2026): Today's Full mock item linked an exam with 0 published mocks. UI-1 adds
  `lib/exams/availability.ts` (server only; exams.is_active + fn_public_mock_counts + Current Affairs published, cached 5 min,
  tag "categories", a failed read is never cached) and Today is its first user (the Full mock item needs >= 1 published mock).
- **Still deciding on their own:** onboarding's exam picker, `app/(public)/exams/page.tsx`, the FAQ copy
  (`lib/landing/landing-copy.ts`), and the landing / nav data (`lib/landing/landing-page-data.ts`, same reads, own cache key).
- **Fix:** each moves to `loadExamAvailability()` (and its helpers `isExamLive` / `examHasPublishedMock`) in its OWN lane, one
  surface per change, screenshots before / after; no copy change beyond what the source changes. Then retire the duplicate reads.
- **Gate:** UI1-TODAY pins Today's use; each migrating lane extends it (or adds its own check) so no surface reads
  fn_public_mock_counts directly once moved.

## UI-CSS-MAP-WEIGHT (owner, 2027-01-02 — from UI-3; same cause as UI-4's lesson page): CSS Module maps ship as JS (CLOSED 2 Jan 2027; remaining items moved to ANSWER-CSS-PLAIN)

- **Done (main + prod baeff1b3, 2 Jan 2027, no dispatch):** the UI-0 pieces style through ONE plain stylesheet,
  components/student/student-ui.css (46 sui- classes, not in the root layout), so no student-ui class map ships as JS;
  UI-3's result-view.tsx and answer/player-bar.tsx moved too. Gates UI0-ROOT-CSS RC-3 / RC-3b / RC-3c (no file imports
  the old module, no other stylesheet defines a sui- class) with the owner's answer-folder exception (answer.module.css +
  player.module.css only). Caps (owner named OK, total unchanged): /(expo)/expo/page 120,832 → 121,344 B (the plain
  sheet splits the formerly merged CSS into 4 chunks: about +23 B runtime on every route) and
  /(exam)/mock-tests/[id]/take/page 156,160 → 155,648 B (the take page re-check is done).
- **Moved to ANSWER-CSS-PLAIN (owner, 2 Jan 2027):** the practice chooser switch-back to the UI-0 pieces and the
  /flashcards/[id]/review + /battles cap re-check.

## ANSWER-CSS-PLAIN (owner, 2027-01-02 — from UI-3): the shared answer player on plain sui-style CSS + the UI-CSS-MAP-WEIGHT leftovers (OPEN, one later cleanup lane)

- Convert `components/student/answer/answer.module.css` + `player.module.css` to plain CSS with prefixed class strings (the
  UI-CSS-MAP-WEIGHT pattern), so the practice session, drill and mock result routes stop paying for the two class maps in
  first-load JS. Then drop the answer-folder exception from UI0-ROOT-CSS RC-3 and UI0-COMPONENTS CO-8. Measure on a real
  build; lower any route cap that gained room (owner named OK).
- **Also here — ROUTE-HEADROOM-1 cap cuts (owner, 2 Jan 2027: DEFERRED, not refused):** after UI-4 and UI-1b (the drawer
  facts) land, measure ONCE with their code included and propose lowering `/(site)/exams/[slug]/page` (cap 124,416 B) and
  the lesson route `/(site)/learn/[...path]/page` + `/(site)/hi/learn/[...path]/page` (cap 111,104 B). Target room: ≥ 1 KiB
  on `/exams/[slug]`, ≥ 512 B on the lesson route; a 0.1 KiB step is allowed (owner named OK), otherwise 0.5 KiB. Measure on
  the server-checks build with the fixed CI key (a build in another folder differs by up to 29 B). Proposal as measured on
  7f224e77, before UI-4 / UI-1b: 116,224 B (1,186 B room) and 110,899 B (633 B room). The cuts need the owner's named OK.
- **From UI-CSS-MAP-WEIGHT (owner, 2 Jan 2027):** switch the practice chooser back to the UI-0 components
  (`app/(site)/practice/chooser-parts.tsx` are copies with the same markup / data hooks, styled by attribute in
  chooser.module.css with student-ui's exact values — delete them). This needs a gate change: F2 T-09 asserts the
  chooser.module.css attribute rules for the buttons and row links (exact diff → owner named OK). /practice measured
  107,342 of 107,520 B on baeff1b3 — the switch must stay under its cap on a real build.
- **Also from UI-CSS-MAP-WEIGHT:** re-check /flashcards/[id]/review and /battles (UI-3 moved their caps +1 / −0.5 KiB, total
  unchanged, for a webpack regroup of a shared chunk with no code change there) and lower any cap that gained room —
  owner named OK.

## RANK-STAGE-CONFIG (owner D1, 2027-01-01 — from UI-3): the rank display stage thresholds as configuration (OPEN)

- **Now (UI-3):** the mock result shows the EARLY-stage display only: the percentile band ("Top 1/5/10/25/50%" or "Keep
  going"), only when ≥ 30 real first attempts rank the mock (RANK_MIN_COHORT); no rank number, no "of N", no percentile
  number (`lib/assessment/rank-band.ts`, gate UI3-PLAYER).
- **To build:** the stage per exam (early < 1,000 students · growing 1,000+ · big 10,000+, MOCK_RULES_FREE_PRO "Rank display
  strategy") from configuration, never hard-coded; the growing stage shows the rank number only to the top 100, big shows
  full ranks. The thresholds are a config row activated only after the code that reads it is live (DEPLOY-BEFORE-ACTIVATE).

## LEADERBOARD-RANK-RULE (owner, 2027-01-01 — from UI-3): the mock leaderboard page still shows rank numbers (OPEN)

- `/mock-tests/[id]/leaderboard` shows "#N" rows and the student's rank; the early-stage rule (above) allows the top 10 only
  and the student's band, never "of N". UI-3 removed the result page's link to it (the result never shows a rank number).
- Fix with RANK-STAGE-CONFIG in the MOCK-RULES lane; gate the leaderboard with the same `percentileBand` rule.

## PRACTICE-PACE-COMPARE + REVIEW-AVG-TIME (owner D3 / D4, 2027-01-01 — from UI-3): cohort comparisons (OPEN)

- The approved mockup shows "faster than X% of students on this question" (practice) and "Average 1:05" (answer review).
  Neither exists: practice_answers is own-rows only (RLS) and no cohort aggregate is computed. UI-3 hides both (honest data).
- Needs a read-only SECURITY DEFINER aggregate with a minimum cohort (a DB lane: backup, migration, SECDEF allow-list, live
  gates). Per-question time vs average is a Pro analysis (MOCK_RULES_FREE_PRO).

## DB-SCRIPT-QUARANTINE (owner, 2027-01-01 — from TOPIC-MASTERY-1): old apply / migration-runner scripts must refuse by design (DONE 1 Jan 2027 by CI-HYGIENE-2 — owner D4 chose "retire": the 11 runners are deleted and gate DB-SCRIPT-QUARANTINE blocks any new one; see the BUILT entry of the same name further down)

- **Why:** on 31 Dec 2026 the TOPIC-MASTERY-1 lane started `scripts/apply_learning_migrations_53_56.cjs` by mistake (a wrong
  file lookup). It stopped only because the worktree had no `.env.local` ("No PostgreSQL connection string found"); it
  must refuse by design, not by luck.
- **Scope (11 scripts):** `scripts/apply_learning_migrations_53_56.cjs`, `scripts/apply_migration48.cjs` … `51`,
  `scripts/apply_migration57.cjs` … `61`, `scripts/run_migration_62.cjs`, plus any other script that runs migration SQL
  outside `scripts/db/apply-migration.cjs` (find them with a sweep for DDL in scripts/).
- **Fix:** the CA-PREPUBLISH pattern (owner D5, 31 Dec; `scripts/test_ca1_forensic_suite.cjs` lines 1–51): a guard at the very
  top that runs only when every database / Supabase URL it can see points at 127.0.0.1 / localhost / ::1, and also
  requires an explicit `--apply`; a missing or broken value refuses; nothing connects before the check. Or retire the
  scripts (applied migrations go through `scripts/db/apply-migration.cjs` only).
- **Gate:** an offline check (like CA-PREPUBLISH) that every such script carries the guard, with negative controls.

## TOPIC-MASTERY-1 (owner Step 0 approval, D1–D7, 2026-12-31): real per-topic status for the topic rail (TM-1a: 197 APPLIED 1 Jan 2027 10:09Z; released with it)

- **TM-1a**: migration 197 `fn_topic_status(p_topic_ids uuid[])` — read-only, signed-in student only, nothing on the submit or result paths; gate TOPIC-MASTERY-197-LIVE (35 checks, 6 negative controls). Realistic p95 7–22 ms (31.9 ms at 32 concurrent sessions), heavy 37–48 ms alone. Report: `docs/ops/TOPIC_MASTERY_1_STEP0.md` §11.
- **Owner 1 Jan 2027:** named OK on cd077978 (allow-list +1, 11 mirror gates, "not team" audit row) and the LIVE-ISOLATION line; CA75-RESILIENCE edit refused → reverted, 197 above 195 in L-0a; undrawn steps don't block Mastered (confirmed); no load test on the project DB.
- **197 APPLIED 1 Jan 2027 10:09:18Z** (owner conditional "go DB" + "release", after UI-0's push 53119946770 + deploy 53122386426): backup
  `pre-197-topic-mastery-apply-2027-01-01T10-07-38-resilient` verified 100%, TLS clean, CI idle; project md5(pg_get_functiondef)
  6ab0bdc4914bbb6b792bf2f27798c0d9 = local; SECDEF-RATCHET live 8/8 (163 / 80 / 80); anon / service_role → 42501;
  TOPIC-MASTERY-197-LIVE post-apply 28/28 (22 s; p95 realistic 6.7 ms, heavy 41.6 ms); pending_migration marker removed.
  Pre-apply: rebased on 54d746d3, offline 289/289, local copy 35/35, --pre 35/35, dry run OK.
- **Open after the release:** the ONE live dispatch (admin_mfa=true); re-pin TOPIC-MASTERY-197-LIVE's measured time from it;
  TM-1b (UI feed + rules editor, separate prompt); USER-TOPIC-MASTERY-RETIRE; DB-SCRIPT-QUARANTINE.
- **TM-1b** (UI feed + TOPIC_MASTERY_RULES admin editor with audit) waits for UI-0 on main; separate owner prompt. The rules row is written only after the code that reads it is live.
- **TM-1b → Today's Weak topics (owner, 1 Jan 2027, from UI-1 TODAY):** once topic status is real, Weak topics skips topics whose
  status is Strong or Mastered, ranks the rest by open mistakes (today's pickWeakTopics order), and shows "Not enough data"
  as is. If no topic remains, the section is hidden (not the EmptyState). Pin it in UI1-TODAY (with a negative control) in
  the TM-1b change. Until then UI-1 is unchanged: the rail draws only "learned" and an empty list shows the EmptyState.
- **USER-TOPIC-MASTERY-RETIRE** (D2): `user_topic_mastery` stays untouched (0 rows, no writer); retire it in a later migration.

## UI-0c ICON SIZES (owner D2, 2027-01-01 — from UI-0b ICONS): the area-by-area sweep to 16 / 20 / 24 px and Lucide (OPEN)

- Decision 202 allows icon sizes 16 / 20 / 24 only and Lucide only. UI-0b fixed the student shell, the nav, every former
  brand-icon place and the `<Icon>` wrapper. It did not sweep the rest: gate **UI-ICONS-1** IC-8 keeps two ceilings that
  only go down — icon uses not 16 / 20 / 24 px **≤ 393** and hand-drawn inline SVG icons **≤ 85** (the values the gate
  enforces: OFF_SIZE_MAX / HAND_DRAWN_MAX, measured after UI-0b; 398 / 87 on main a9e13b50, the Step 0 count there 411).
- Step 0 list (file:line, component, px): `docs/ops/UI_0B_ICONS_STEP0.md`. Counts for any commit:
  `node scripts/test_ui_icons1.cjs --counts-at <ref>`. Lower each ceiling to the measured count when an area lands.
- Sweep area by area with 360 + 1440 screenshots: 12 / 13 / 14 → 16, 18 / 22 → 20. **Decide there** the empty-state art
  sizes (32–64 px, about 40 uses) and the big card icons. Hand-drawn SVG icons (store, wallet, redeem, streak recovery,
  expo, visitor header, status chip, focus frame, spinner, landing icons, admin rewards) move to Lucide.
- Out of scope: the exam console (UI-2; UI-ICONS-1 IC-7 keeps its icon fingerprints), and illustrations, charts and logos
  (rule 5: avatars, Veer, coins, charts, progress rings, watermark, social logos).
- The other stroke widths in the code (about 50 `strokeWidth` overrides) go to Lucide's 2 px in the same sweep.

## RELEASE-TRAIN-2 (owner brief + D1–D8, 2027-01-01): release train for code-only lanes (BUILT, local on ci/release-train-2 in C:/cl-release-train-2; CI change → releases alone, no dispatch; queue: after CI-HYGIENE-2, on "release")

- **What:** `scripts/ci/train.cjs` (READY-TRAIN admission with the D1 code-only scope, cherry-pick train in its own
  worktree — lane branches never move, pure-addition conflicts only in BACKLOG.md / the Offline gates list /
  offline_added, the FULL offline list + server checks + prepush once, D3 drop with max 2, #175 security FAIL = stop and
  ask, D4 dispatch need; it never pushes main), `scripts/ci/affected-gates.cjs` + `gate-trace-hook.cjs` (local speed
  aid only, fails closed, gate map in `E:\cl-tools\notes\train\gate-map`), `scripts/ci/heavy-lock.cjs` (HEAVY-LOCK).
- **Rules:** "Release train (#141 v2)" in `docs/ops/RELEASE_RUNBOOK.md` + one CLAUDE.md bullet; the old ADMIN-BUTTONS
  train paragraph is now a pointer.
- Gate **RELEASE-TRAIN-2** (`scripts/ci/test_release_train.cjs`, offline list): 20 checks with negative controls,
  incl. an end-to-end train in a temp git repo (3 conflict kinds resolved, a real conflict drops its lane, D1 refusals,
  lane branches unmoved).
- **Pins (owner named OK 1 Jan 2027, exactly):** Offline gates + `q RELEASE-TRAIN-2 node scripts/ci/test_release_train.cjs || fail=1`
  after the AUTH-RESIL line (local list 289 → 290 incl. TSC/LINT); `offline_added` + "RELEASE-TRAIN-2" after "CA-8-4"
  (58 → 59). Real counts are re-reported after the rebase onto CI-HYGIENE-2.
- **Not proven yet:** no gate map exists until the first `--build-map` on main after this release; the first real train
  is the proof of the train side.
- **CHANGED-FN-GREP-SCRIPTS-DB (from CA-8.4; owner confirmed in chat 1 Jan 2027, wording only):** the changed-function
  grep in CLAUDE.md and RELEASE_RUNBOOK (item 3, the PINNED-GATES-1 migration-list grep and its two function greps) and
  the MIGRATION_RUNBOOK §4 EARLIER-GATES wording now also search `scripts/db/*.cjs` (PASSAGE-GROUPS-P1/P2A/P2B-LIVE live
  there); the migration-list grep and §4 added on the owner's second OK (1 Jan 2027).
- **Local server checks (owner, 1 Jan 2027):** must pass 10/10 locally before the push (push CI is the second check, not
  a substitute). The 1 Jan runs on 3f6db261 hit a JS heap OOM in SC-BUILD twice → LOCAL-BUILD-HEAP. Rerun once at the
  lane's turn, with Chrome closed and ≥ 1.5 GB free.

## HEAVY-LOCK-RACE (owner, 2027-01-01 — added to RELEASE-TRAIN-2): two lanes both took BUILD locks at 14:56:14Z (BUILT in RELEASE-TRAIN-2, local)

- **Seen:** 3 heavy jobs with 2 builds at once — hand-made lock files are check-then-create, so two lanes that check
  at the same moment both start.
- **Fix:** `scripts/ci/heavy-lock.cjs` creates the lock with an exclusive create ('wx'), THEN re-lists the folder; > 2
  locks, or > 1 build lock for a build (counting its own) → it deletes its own lock and retries after a random backoff
  (1–5 s, growing to 30 s). A lock still being written counts as a build. Stale rule unchanged (> 90 min + dead PID).
  New CLI for every lane: `node scripts/ci/heavy-lock.cjs --lane <LANE> --kind offline|build -- <command>` and `--status`.
- **Proof:** RELEASE-TRAIN-2 HL-3 (a competitor planted between create and re-count: own lock deleted, retry wins; build
  and offline) and HL-4 (separate processes started at the same instant, 6 rounds: never 2 builds, never 3 slots; the
  local run lost and resolved 17 races). Negative control (run once, not in the gate): the same code without the
  re-count fails HL-4 with 2 builds held at once.
- **Rules:** CLAUDE.md HEAVY-LOCK bullet, RELEASE_RUNBOOK "Before every push", and the shared note
  `E:\cl-tools\notes\HEAVY-LOCK.md` (owner text kept; a "How" section added). Until RELEASE-TRAIN-2 is on main the
  note points lanes to the script in C:\cl-release-train-2.

## LOCAL-SERVER-CHECKS-POLICY (owner to decide, 2027-01-02 — from RELEASE-TRAIN-2) (DECIDED 2027-01-02)

- **Seen:** the local server checks cannot build on the 8 GB laptop even with the machine exclusive: 7b5e305c, HEAVY-LOCK
  kind=exclusive, free 2.47 GB at start (< 3 GB, so Node's default heap), SC-BUILD exit 134 HeapOutOfMemory, free min
  434 MB. Earlier: 3f6db261 ×2, 05b78f03 (all OOM).
- **This release only (owner named OK, 2 Jan):** RELEASE-TRAIN-2's local server checks are waived because its diff
  changes no app runtime code (proof: changed paths listed, none under app/, components/, lib/, middleware*,
  next.config*, package*.json, open-next*, wrangler*, public/); proof = offline N/N + prepush green on the exact commit,
  and the push CI `server-checks` job (4 GB heap) green. Note: prepush.yml runs only scope + worker-probe; the CI
  server-checks job runs in push CI of main, and cloudflare-deploy.yml waits for it before any deploy.
- **Owner decides:** may tooling / docs-only lanes (the same path list) always use the CI server-checks job instead of
  the local run, until the RAM upgrade? Today's rule (RELEASE_RUNBOOK "Before every push" item 5) still requires local.
- **Decided (owner, 2 Jan), then widened the same day once prepush had the job:** Local server checks are optional for every lane. The proof before main moves is the prepush-server-checks job green on the exact commit (same job as push CI: 4 GB heap, all four modes, ROUTE-JS-BUDGET); push CI's server-checks on main is the second check. A failure in either = STOP (after the push: main red and frozen, no rerun without the owner's OK). UI lanes still build locally for screenshots (fixture build; 3 GB heap only if free, exclusive lock). Written into CLAUDE.md +
  RELEASE_RUNBOOK items 5 / 5c / train step 4 (no app-vs-no-app split).

## PREPUSH-SERVER-CHECKS (owner named OK #175, 2027-01-02 — from RELEASE-TRAIN-2) (BUILT)

- **Why:** the 8 GB laptop cannot build the local server checks, and prepush ran only scope + worker-probe, so no
  lane had server-checks proof before main moved without a local build. Now the `prepush-server-checks` job is that
  proof for every lane (LOCAL-SERVER-CHECKS-POLICY: local server checks optional).
- **Built:** `.github/workflows/prepush.yml` runs a copy of ci-gates' `server-checks` job as `prepush-server-checks`
  (needs only scope, no failure-log artifact; ~6–7 runner-min per code run, beside the worker probe, so the wall time
  stays ~8 min). DEPLOY-GATE-1 G-22 pins the copy (+9 controls, only `with-server.cjs` + `supabase-blackhole.cjs` of
  scripts/live allowed); ROUTE-BUDGET-STABLE-KEY K-2b/K-4/K-5 hold prepush to the same key rule (+3 controls).

## TRAIN-SC-OPTIONAL (2027-01-02 — from PREPUSH-SERVER-CHECKS) (BUILT)

- **Was:** `scripts/ci/train.cjs` ran `server-checks-local.cjs` on every train (step 2 of its checks) and counted a red
  (incl. an out-of-memory build) as a train failure that dropped a lane.
- **Built:** the train runs the offline list, then prepush; the prepush run's `prepush-server-checks` job is its only
  server-checks proof (`--port` is gone). `prepush.cjs` now prints each server check as `PASS|FAIL  SC <ID>` and each
  job as `JOB <name> <id> <conclusion>`; `train.cjs` `prepushFailure()` classifies a red prepush by those ids (auth
  modes / LOG-SCAN → #175 stop; a build or budget red → one lane drops; a red server-checks job that names no check,
  or no job list → stop, fail closed; server checks green + worker probe red → drop). Gate: RELEASE-TRAIN-2 TR-8 (no
  local server checks in the train) + TR-11 (7 cases, prepush.cjs round trip, 2 negative controls); prepush self-test
  +2 cases.

## EXCLUSIVE-STARVATION (owner named OK, 2027-01-02 — from RELEASE-TRAIN-2) (BUILT in RELEASE-TRAIN-2)

- **Seen:** the exclusive server checks on 7b5e305c waited behind a rotating set of lanes (UI-3, UI-4,
  UI-CSS-MAP-WEIGHT): every time one lock went, another lane took a free slot.
- **Fix:** an exclusive acquirer that has to wait writes `<dir>/<LANE>.pending-exclusive`; new offline / build
  acquirers wait while a marker exists; the marker goes on acquire, give-up or exit; stale rule as for locks (> 90 min +
  dead PID). Gate RELEASE-TRAIN-2 HL-9 (marker written / removed, offline + build wait, stale marker deleted, give-up
  removes it; separate processes: exclusive acquires before a later offline job) with an in-gate negative control (the
  copy without the one `PENDING-CHECK` line lets the later offline job in first).

## LOCAL-BUILD-HEAP (owner, 2027-01-01 — from RELEASE-TRAIN-2): local server-checks build runs out of JS heap at ~2 GB on the 8 GB laptop (BUILT in RELEASE-TRAIN-2, owner named OK 2 Jan 2027)

- **Seen:** `node scripts/ci/server-checks-local.cjs` on 3f6db261 (RELEASE-TRAIN-2), twice: SC-BUILD exit 134,
  "Reached heap limit Allocation failed - JavaScript heap out of memory" in the Next.js build worker at ~2,020 MB heap;
  build-diag free memory start 2,492 / min 368 MB and start 2,584 / min 404 MB (total 7,502 MB). Another lane's build
  had just finished; Chrome was open.
- **Consider:** `--max-old-space-size=3072` for the LOCAL build only, and only when ≥ 3 GB is free (the script sets the
  build's own NODE_OPTIONS today, so it needs an opt-in flag there; CI stays as it is). An OOM build stays a failed run
  (HEAVY-LOCK point 5), never a pass.
- **Third time (2 Jan, 05b78f03, Chrome closed, under a HEAVY-LOCK build slot):** SC-BUILD exit 134 CRASH:HeapOutOfMemory,
  free start 1,945 / min 7 MB — two other lanes' offline lists ran beside it (allowed by the 2-slot rule).
- **Built (owner named OK 2 Jan, exactly two changes):** (1) `server-checks-local.cjs` gives the build
  `--max-old-space-size=3072` ONLY when ≥ 3 GB is free at start (measured after the lock), else the old options; no
  CI workflow or deploy-build change. (2) `heavy-lock.cjs` kind `exclusive` (taken by server-checks-local itself, also
  in train.cjs): starts only when no other lock is held, every other acquirer waits while it is held; same exclusive
  create + re-count; stale rule unchanged. Gate RELEASE-TRAIN-2 HL-6 (waits both ways + races + an in-gate negative
  control: the copy without the 5 `EXCLUSIVE-CHECK` lines fails), HL-7 (separate processes, exclusive always alone),
  HL-8 (heap rule + lock + refusal under a non-exclusive slot). Out of memory again with the machine exclusive = RAM
  limit: stop and report.


## RESIL-ACCESS (owner brief + decisions D1–D6, 2026-12-31): store redemption, honest "couldn't check access", blocked captcha, HSTS, Gemini removal, offline page (BUILT part 1, local on feat/resil-access in C:/cl-resil-access; push after RESIL-MOCK and CA-8.2 (rebase), on "release", then ONE live dispatch (payments/auth/security))

- **R15 store redemption** (D1): `/api/store/redeem` runs sign-in → coins switch (409 `{code:"paused"}` while off, before any coin read) → a UUID key from the confirm button (reused on a retry) → `fn_claim_reward_item` as is (one transaction, row locks on the reward and wallet, ledger key UNIQUE). A retry with the same key returns the first claim (`replayed`). No migration. The live definition was checked read-only on 31 Dec after CI-DB-WAIT: one overload, SECURITY DEFINER, `search_path=""`, EXECUTE postgres + service_role only, body = migration 006.
- **R16 access "unknown"** (D5): an access check that did not answer is "unknown". It stays locked and shows "We couldn't check your access / Try again", never Pro or a price. This covers every Pro surface: lessons, articles, course lists and player, mistakes, Memory Lock, Performance, Flashcards (the review itself stays fail-closed).
- **R21 blocked captcha**: a Turnstile or Google script that fails to load is reported at once ("couldn't load on this network"). Retry reloads the Turnstile script; a second failure offers "Reload page". There is no "Continue with Google instead" when Google is blocked too.
- **HSTS** (D2): `Strict-Transport-Security: max-age=31536000` in production, no includeSubDomains, no preload. Security doc corrected: HSTS value, and no CSP claimed (D6).
- **Gemini removal**: `services/ai/gemini-provider.service.ts` (key in the URL), the orchestrator and the smoke script are deleted. Five phase 3e suites are archived under `scripts/archive/phase3e/` behind a refusal guard.
- **Offline page** (D4): `public/offline.html` + `public/sw.js`. The worker keeps only /offline.html, answers only failed page loads and stores nothing else. Registration (production over https only) is rendered from the root layout in part 2 — the site layout shape is pinned by ONBOARD-FIX-1 OF-01; until then the worker is inert. Off switch: `docs/ops/OFFLINE_PAGE.md`.
- Gate **RESIL-ACCESS** (`scripts/test_resil_access.cjs`, offline list): 25 checks with negative controls.
- **Pins (owner named OK 31 Dec):** SERVICE-ROLE-RPC-GRANTS +1 caller and the SECDEF allow-list reason (in advance);
  SIGNIN-REDESIGN-1 S-5 google-signin-button 7612ee2194e6c0eb → 9fc3a6c33847f58d, turnstile-widget 1339d870e52c4e77 →
  8a15081d631fa4c7; ADMIN-UX-9 B-01 master-lesson-page 8e64914242681aee → e354c6d13a7745d6, master-lesson.service
  6ec740c301ff2154 → 8b8763a7b8d7ac2c. No new external script host; the scripts loaded on sign-in are unchanged.
- **Route caps (ROUTE-JS-BUDGET, owner named OK 31 Dec), gzip bytes, `scripts/ci/route-js-budget.json`:** the R21 client
  code (blocked-script store, Turnstile reload, Google notice, card copy) runs on the three sign-in pages. Laptop build on
  27576a5c: login 124,398, signup 125,226, forgot-password 120,380 (+494 / +502 / +367 over). Caps: `/(auth)/auth/login/page`
  123,904 → **124,928**; `/(auth)/auth/signup/page` 124,724 → **125,440**; `/(auth)/auth/forgot-password/page` 120,013 →
  **120,832** (laptop size + 29 B CI drift, rounded up to the next 0.5 KiB). No other cap changed.
- **Worker size (WORKER-SIZE-RATCHET, owner named OK 31 Dec):** deploy 52953166815 of 635120df failed: `route-entries` 8,584 KiB > pin 8,172 + slack (8,581); main ef08f200 was 8,577 (run 52922287833). Pin 8,172 → **8,584** KiB with one `raises` entry (+7 KiB: unknown-access panels on Pro surfaces + locked coin redeem); server-chunks (4,960, under its limit) unchanged. Fix-forward push on the owner's "release" for that push only. WORKER-SIZE-PREPUSH → URGENT.
- **Part 2 (waits for UI-0)**: cause #1 in the shell (a timed-out sign-in check is not "signed out"): app-shell.tsx, student shell, layout; with D3 (keep the page card, hide the shell banner via :has() when a page shows its own card) and the offline-worker registration line in `app/layout.tsx`. Rebase on UI-0 first.

## RESIL-ACCESS-FREEZE-ATOMIC (owner D1, 2026-12-31 — from RESIL-ACCESS): the streak-freeze token is added after the redemption transaction (OPEN)

- `fn_claim_reward_item` debits and records the claim in one transaction. The app then sets the claim FULFILLED and adds 1 to `coin_wallets.freezes_held` in separate writes. If that second write fails, the coins are spent but the shield is missing. It is reported via reportWriteFailure and the claim stays REQUESTED, so staff can see it.
- Fix later with a migration (a fulfil step inside the function, or a dedicated RPC). The 2-shield cap is also checked only in the app today.

## CSP-1 (owner D6, 2026-12-31 — from RESIL-ACCESS): production sends no Content-Security-Policy (OPEN)

- Checked anonymously on 31 Dec: `/` sends nosniff and X-Frame-Options DENY, no CSP. The security doc now says "Not set" (§4.1).
- A CSP needs nonces for the inline scripts (theme, lite mode, auth hint, nav prefs, focus mode, offline-page registration) and the Turnstile / Google / Razorpay origins. Start in report-only mode. Own lane.
## CA-8.2 (owner brief, 2026-12-30 — mockup tab "Admin review"): Current Affairs fast review screen (BUILT, local on feat/ca-8-2, rebased onto 966f0d07; code only, no migration; screenshots approved 31 Dec with 2 fixes (done), 4 pins + CI listing applied on the owner's named OK; push on "release", then deploy, anonymous check and ONE live dispatch with admin_mfa=true — owner 31 Dec)

- **What it is:** `/admin/current-affairs/review` (key `current_affairs.edit`, the same key as the Studio; Approve needs `current_affairs.publish`). A queue of DRAFT / IN_REVIEW stories, newest first, filters by category, source tier and flags; a drawer with the feed item (plain text, untrusted) on the left and the draft for students (editable) on the right; automatic check chips (schema, links safe, source tier, category mapped, similar story); 3 required checks; Approve & next (A), Reject with reason (R), Edit, J / K. Same pattern and shared parts as Questions › Review.
- **Approve uses the existing path:** save (PUT, only if changed) → submit (a draft) → approve. Two server rules were added to that path: Tier 4 sources can never be the only source (`TIER4_ONLY`; a failed sources read refuses), and an incomplete review record is refused (`CHECKS_INCOMPLETE`). Reject = the existing archive with a required reason (audit action `REJECT_ARTICLE`). Nothing is published from this screen; publish stays the Studio's compile + publish.
- **Event date:** empty for machine drafts (never the feed date); must be a real day, not in the future (IST); saved as `news_date`.
- **Fixed on the way (Step 0 bugs):** B1 `saveDraft` always failed as a duplicate of itself (the save now passes the article id AND the strict gate adapter honours gate 5’s exclude, checksum + headline — this also closes CA-GATE5-EXCLUDE; another article with the same content is still a duplicate); B3 submit / approve said success when no row moved (now `NOT_A_DRAFT` / `NOT_IN_REVIEW`, the article row untouched).
- **Not done (follow-ups):**
  - **B2 → its own lane CA-STUDIO-B2** (below; MUST FIX BEFORE THE FIRST PUBLISH).
  - **CA-RAW-FEED-TEXT:** the raw feed text is not stored; the left panel shows the stored machine draft as plain text. Keeping the raw text needs a migration (owner decides).
  - **CA-MERGE-SIMILAR:** no merge exists in the CA services; the screen shows "Similar story" (headline words, ±3 days) and says to reject a duplicate. A merge needs its own design.
  - **reviewed_at:** no such column; the review record lives in the audit log metadata.
  - The 12 category labels are written in both CA-8.2 (`lib/current-affairs/review-rules.ts`) and CA-8.3 — one shared map later.
- **Gate:** CA-8-2 (`scripts/test_ca8_2.cjs`, 13 checks, each with negative controls).
- **Owner 31 Dec — screenshots approved with 2 fixes (done, E2E asserts both at 3 sizes):** "Your checks" label on top with the 3 checks left-aligned under it; on a phone (480 px or narrower) Approve & next is full width on its own bottom row, ‹ › Edit Reject on the row above.
- **Gate pins — owner named OK 31 Dec (each diff is only the new route on `current_affairs.edit` and its nav tab), applied:** SEC1C S-01 admin pages 65 → 66 (+current-affairs/review); ADMIN-UX1B AB-02 `AFTER_RA` = { /admin/current-affairs/review: current_affairs.edit } (the pre-R-A baseline file untouched; the page counts as staff only while its guard names that key); ADMIN-UX-13 U-09 nav.ts e3bbd77920e86759 → 9425aa0455ce6f51 (tabs Studio + Review, both current_affairs.edit, + the ROUTE_PERMISSIONS line); ADMIN-UX-16 U16-05 both staff lists + /admin/current-affairs/review. CI list: `q CA-8-2 node scripts/test_ca8_2.cjs || fail=1` right after CA-8-3's line, `offline_added` + "CA-8-2" after "CA-8-3".

## CA-PREPUBLISH (owner brief, 2026-12-31): CA-STUDIO-B2 + CA2-SUITE-QUARANTINE in one lane (BUILT, local on feat/ca-prepublish in C:/cl-ca-prepublish; code only, no migration, no DB action; push on "release" after RESIL-ACCESS part 1 and UI-0, then ONE live dispatch)

- **Step 0 findings (31 Dec, read-only):**
  - B2 was wider than its entry below: the drawer sent taxonomy `[]` AND exam `[]` and left learning / question out, and `saveDraft` deleted all four mapping tables and re-inserted from the request without checking a single write. So any Studio save would wipe the exam, learning and question mappings.
  - `saveDraft` refused only PUBLISHED versions (APPROVED / COMPILED / ARCHIVED were editable in place).
  - The CA-7.4 archive guard is unconditional (no ref check), and the only project in `.env.local` is production.
  - The same scan found 5 more legacy CA suites writing live CA rows with TLS verification off: `test_ca3_forensic_suite.cjs` (also `DELETE FROM public.current_affairs_articles` with no filter), `test_ca5`, `test_ca6`, `test_ca72_feed_adapter.cjs` (own rows) and `test_ca1` (rolled back).
- **Owner decisions (31 Dec):**
  - **D1:** a mapping list left out of a save keeps the stored mappings; a list that is sent is the complete list (only gone rows removed, only new rows added, every write checked). The Studio drawer leaves all four out (it has no mapping controls).
  - **D2:** only DRAFT / IN_REVIEW versions are saved (`NOT_EDITABLE`).
  - **D3:** while a story has a published version, a draft save cannot change its mappings (`MAPPINGS_LOCKED_PUBLISHED`) → backlog CA-VERSION-MAPPINGS.
  - **D4:** Studio "Create" stays as it is (gate 1 refuses, nothing written) → backlog CA-STUDIO-CREATE-TAXONOMY.
  - **D5:** local-only guard: refuse unless every database / Supabase URL (process env and `../.env.local`) is 127.0.0.1 / localhost / ::1; a missing or broken value refuses. Owner scope added 31 Dec: all 7 suites (ca1, ca2, ca3, ca5, ca6, ca72, ca73). Confirmed first: none of the 7 is run by any workflow, CI runner or package script.
  - **D6:** one gate, CA-PREPUBLISH.
- **Built:**
  - `lib/current-affairs/mapping-save.ts` (the plan: keep / remove / add / update per list), `saveDraft`: fail-closed read of the stored mappings, the plan before any write, D2 + D3, checked writes. Not one transaction (no RPC without a migration): a failed write stops the save and names the list, and no step deletes a row the save still wants.
  - The Studio drawer sends no mapping list on an edit (create unchanged). The CA-8.2 review save is unchanged (sends all four; an unchanged list now writes nothing, and exam display priority is no longer reset to 100).
  - The 7 suites start with one identical guard (fs / path built-ins only before it; nothing connects).
- **Gate:** CA-PREPUBLISH (`scripts/test_ca_prepublish.cjs`, 13 checks, each with negative controls incl. the old behaviour and an unguarded copy): P-01..P-09 run the real service on an in-memory database; S-01..S-04 run each suite copy in a temp folder under a preload that blocks every module load and fetch (42 refusals, 14 local passes stopped at the first module load).
- **Pins (owner named OK in advance, applied):** `q CA-PREPUBLISH node scripts/test_ca_prepublish.cjs || fail=1` right after CA-8-2's line in `ci-gates.yml`; `"CA-PREPUBLISH"` after `"CA-8-2"` in `offline_added` of `scripts/ci/ci-speed1-gate-pin.json`. No other gate changed (CA-8-2 13/13, SEC-1B 28/28, ADMIN-BUTTONS-1 10/10, TYPES-1 9/9 unchanged).
- **CA73-SUITE-LIVE-WRITE** is closed by this lane (the suite refuses anything but a local database).

## CA-VERSION-MAPPINGS (owner, 2026-12-31 — from CA-PREPUBLISH D3): mappings per version, not per article (OPEN; migration, own lane)

- Taxonomy / exam / learning / question mappings belong to the article, and the student page reads them next to the published version. A draft revision cannot carry its own mappings, so CA-PREPUBLISH refuses any mapping change in a draft save while the story has a published version (`MAPPINGS_LOCKED_PUBLISHED`).
- Fix: version-scoped mappings (migration), copied into a revision and switched with the published pointer.
- **Condition (owner):** must land before CA-8.4 if CA-8.4 adds or changes mappings on published stories.

## CA-SAVE-ATOMIC (owner, 2026-12-31 — from CA-PREPUBLISH): the draft save as one transaction (OPEN; migration, same DB window as CA-VERSION-MAPPINGS)

- `saveDraft` writes the article, the version, its sources and up to four mapping lists as separate calls. Since CA-PREPUBLISH a failed mapping write stops the save, names the list and never wipes a list, but the earlier steps stay written (the sources step still deletes and re-inserts without checking).
- Fix: one SQL function (RPC) that runs the whole save in one transaction, with the same rules (DRAFT / IN_REVIEW only, mapping diff, published lock); gate with negative controls.
- **Condition (owner):** in the same DB window as CA-VERSION-MAPPINGS.

## CA-STUDIO-CREATE-TAXONOMY (owner, 2026-12-31 — from CA-PREPUBLISH D4): Studio "Create" cannot pass gate 1 (OPEN)

- The Studio drawer has no taxonomy picker, so a new manual draft is sent with `taxonomyMappings: []` and gate 1 always refuses it. Nothing is written (fails closed). Fix: a taxonomy picker (UI) in the create path, with a gate.

## CA-STUDIO-B2 (owner, 2026-12-31 — found in CA-8.2 Step 0): the Studio editor drawer sends empty taxonomy mappings — MUST FIX BEFORE THE FIRST PUBLISH (BUILT in CA-PREPUBLISH, local)

- The Studio's own editor drawer (Current affairs › Studio) sends `taxonomyMappings: []` on save. Gate 1 refuses that save, so editing a story from the Studio fails; with gate 1 off, the save would wipe the story's mappings.
- The CA-8.2 review screen does not use that drawer (it sends the stored mappings back unchanged), so review + approve work; the Studio editor is the broken path.
- Fix: the drawer loads and sends the story's existing mappings (or omits the field so the service keeps them); gate with negative controls (a Studio save keeps the mappings; an empty list is refused, never written).
- Condition: must be fixed before the first story is published (CA_SYNC_ENABLED is OFF today). Own lane, code only.

## CA2-SUITE-QUARANTINE (owner, 2026-12-31 — found in CA-8.2): two legacy CA suites write / delete live Current Affairs data — MUST FIX BEFORE THE FIRST PUBLISH (BUILT in CA-PREPUBLISH, local; widened to 7 suites)

- `scripts/test_ca2_forensic_suite.cjs` starts with `DELETE FROM public.current_affairs_articles` (every article), reads the DB URL from .env.local without SAFE-NET and turns TLS verification off. `scripts/test_ca73_real_github_feed_staging.cjs` turns TLS verification off and inserts + deletes one live article (backlog CA73-SUITE-LIVE-WRITE). Neither is in any gate.
- Owner 31 Dec: both must refuse to start against the production project — the same exit guard at the top of the file as the archived CA-7.4 suite (scripts/archive/ca7) — with a gate that proves the refusal (runs each file with a fake env, expects a non-zero exit and the REFUSED line before any connection; negative control: a copy without the guard is caught).
- CA-8.2 ran the offline gates instead (owner accepted 31 Dec): CA75-RESILIENCE 19/19, CA-INGEST-KEY-STATUS 3/3, CA-8-2 13/13 (C82-07), DUP-KEY-OPTIONS 8/8.
- Condition: must be fixed before the first story is published, next to CA-STUDIO-B2. Own lane, code only, no DB action.

## RESIL-MOCK (owner brief, 2026-12-31 — RESILIENCE-AUDIT D1): mock answers and attempt integrity, R1–R7 (BUILT, local on feat/resil-mock in C:/cl-resil-mock; push on "release", then ONE live dispatch for R2 — owner D2)

Matrix: `docs/ops/RESILIENCE_AUDIT_MATRIX.md` (R1–R7). App code only, no migration, no DB write. Server authority,
autosave, tab-switch and anti-cheat rules unchanged; the exam look unchanged (redesign is a later lane).
- **R1 ordered saves** (`lib/assessment/answer-sync.ts`): one save per question on the wire; a newer tap waits and is
  sent when the earlier one returns, so an older answer never arrives after a newer one. A save whose delivery is unknown
  (timeout / network / 5xx other than our 503) is re-sent once 30 s later (HEAL_MS). The submit reads the server's copy
  (GET attempt-state?answers=1) and re-sends every answer it holds differently before scoring. Residual (documented, no
  migration): a request delayed by more than 30 s inside the network could still land late → RESIL-MOCK-SEQ (below).
- **R2 lost session ≠ time over**: save / submit / attempt-state answer 401 AUTH_REQUIRED (signed out), 404
  ATTEMPT_NOT_FOUND (another account), 503 (could not check) — never 409 "closed". The player pauses the autosave,
  keeps every answer on the device, shows "Sign in again" (back to the same test: the take page resumes the same
  attempt and merges the device queue) or "Sign out" (another account); a good state check resumes and sends them.
  STUDENT-UI-AUDIT question (owner 31 Dec): a refused save (database write rule, 42501) used to be "closed" every time,
  so a question outside the paper or a session lost mid-request showed "Time is over — saving stopped" while time
  remained. Now "closed" only when a fresh read shows the attempt closed or past its save window; in time → 503
  (retried), session gone → 401 / 404. Proof: RESIL-MOCK RM-8 (control: the old mapping answers "closed" in time).
- **R3 half-failed submit**: the close is conditional (`status = in_progress`); a failed close is not a success; a retry
  that finds the result row while the attempt is open brings the result up to date, upserts the section rows and
  closes it; only the call that closed it runs Mistake Vault + coins (once). The finalize sweep reads the least recently
  touched first and moves a row it failed on to the back (`last_activity_at`), so stuck rows cannot starve the others.
- **R4 time limits**: save 15 s, submit 45 s, state 10 s (`lib/assessment/fetch-timeout.ts`).
- **R5 countdown**: re-synced to the server's time left on load, when visible again and when back online (midpoint of
  the round trip, moves only if > 2 s off, slow samples ignored; monotonic clock only).
- **R6 exam error screen** (`components/errors/exam-error-content.tsx`, used by `app/(exam)/error.tsx`; plain markup, the shared card's look): no "Go Home"; "Resume test" reloads (the same
  attempt resumes with its answers).
- **R7 (D3)**: the device copies are kept after a submit; the result page compares them with the server and names the
  answers not received ("2 answers were not received by the server before the time limit, so they were not counted:
  Questions 3 and 7."), then clears them. Not counted, never accepted late.
- Gates: RESIL-MOCK (new, offline: RM-1..RM-8, the audit's two simulations are RM-1 / RM-2, negative controls for each);
  fixture page check `scripts/live/test_resil_mock_pages.cjs` (S-1..S-7, local fixture build only).
- Gate changes — owner named OK 31 Dec, all six exactly as reported: PLAYER-RESUME PR-01 (a missing attempt is "not_found", no longer "closed"),
  EXAM-FINALIZE-1 in-memory DB (upsert + the section_results UNIQUE, as in the database), ci-gates.yml offline list +
  `ci-speed1-gate-pin.json` offline_added "RESIL-MOCK" (offline 281 → 282).
- ROUTE-JS-BUDGET (owner named OK 31 Dec, applied): same-folder builds vs origin/main 966f0d07 (gzip, first
  load): take page 154,151 → 156,421 B (+2,270; cap 154,624), result page 146,596 → 147,482 B (+886; cap 146,944); every
  other route +2 B (webpack runtime), all under their caps. Trimmed first (take +2,704 → +2,270, result +1,842 → +886:
  shared error card left as on main, exam error screen in plain markup, no sanitiser import, the result notice reads the
  device copies directly). Lazy chunks were not used: each adds runtime bytes to every route, and signup has 5 B left.
  Caps (today's size rounded up to the next 0.5 KiB): take 154,624 → 156,672 (153.0 KiB); result 146,944 → 147,968
  (144.5 KiB). Owner: these two caps are the CEILING for UI-2 / UI-3 — the exam and result redesign must fit inside
  them; no further raise. (The note field of route-js-budget.json is unchanged: owner "anything else changing in those
  files: STOP"; this entry is the record.)
- Checks (local, 31 Dec): SERVER-CHECKS-LOCAL 10/10 and OFFLINE-LOCAL 284/284 on 0beefd62 (caps applied); RESIL-MOCK 8/8;
  fixture build: RESIL-MOCK-PAGES 9/9, EXAM-UX-1 pages 69/69 (unchanged player layout). Owner "release" 31 Dec; the release
  commit also records D5–D9; offline re-run on it before the push.

## RESIL-MOCK-SEQ (owner, 2026-12-31): per-question save sequence (DB lane, LATER; needs a migration)

A per-question sequence / version number on attempt_answers (the device sends it, the write keeps only a higher one), so
a save delayed in the network by more than 30 s can never land over a newer answer. Today's mitigation (RESIL-MOCK R1):
one save per question on the wire, a heal re-send 30 s after an uncertain delivery, and the pre-submit reconcile (the
submit reads the server's copy and re-sends every answer it holds differently before scoring). Needs: migration +
backup / dry-run / apply, a write-rule change (fn_attempt_answer_writable or a trigger), its live gates, one dispatch.

## RESILIENCE-AUDIT (owner, 2026-12-31 — D10): one entry per risk of `docs/ops/RESILIENCE_AUDIT_MATRIX.md` (OPEN; nothing is built until the owner schedules a lane)

R1–R7 → RESIL-MOCK (above). R8–R14 → PAYMENTS-GO-LIVE checklist (blockers, built in the go-live lane with CRON-TO-CF).
Proposed lanes (matrix D1): RESIL-SESSION (R17–R19), COINS-REDEEM-OFF (R15), ACCESS-UNKNOWN (R16), AUTH-NETWORK (R21, R23,
R24, R30); the rest as single items. Owner decisions D5–D9 (31 Dec 2026, given with the RESIL-MOCK "release"; recorded here,
nothing built in RESIL-MOCK): D5 + D6 → lane AUTH-RESIL (below, after RESIL-ACCESS); D7 → lesson images via our own
domain, no Supabase custom domain now; D8 + D9 → built in the RESIL-ACCESS lane.
- [ ] **RESIL-R15** `/api/store/redeem` works while coins are paused, can double-spend and over-claim stock — LIVE exposure depends on balances (lane COINS-REDEEM-OFF; the S fix: 404 while coins are paused).
- [ ] **RESIL-R16** an access-check error shows "part of Courage Library PRO — See PRO" — LIVE (lane ACCESS-UNKNOWN: "couldn't check" ≠ "not entitled").
- [ ] **RESIL-R17** a lost admin MFA (aal2) session reads "You do not have permission" (lane RESIL-SESSION).
- [ ] **RESIL-R18** a network drop or captive-portal reply during a server action replaces the page with "Something went wrong" (lane RESIL-SESSION).
- [ ] **RESIL-R19** admin editors can lose work when a save hits a network or session failure (lane RESIL-SESSION).
- [ ] **RESIL-R20** client callers parse JSON before checking the status.
- [ ] **RESIL-R21** Turnstile blocked → no sign-in / sign-up / reset; Retry is a no-op — LIVE (lane AUTH-NETWORK).
- [ ] **RESIL-R22** Worker → Supabase data reads have no timeout — LIVE.
- [ ] **RESIL-R23** password reset / code resend say "sent" during an outage; failed code checks use up tries — LIVE (lane AUTH-RESIL). Owner D5: keep the neutral success message; on a temporary send failure show ONE generic "couldn't send right now, try again in a few minutes" for every e-mail (same text whether or not an account exists — no account enumeration); no code-try refund.
- [ ] **RESIL-R24** one OTP rate limit per IP on hostel / college NAT and mobile CGNAT (lane AUTH-RESIL). Owner D6: limit per hashed e-mail (strict) + per IP (looser).
- [ ] **RESIL-R25** lesson images are 1 h signed links to the Supabase host, cached 30 min, no fallback. Owner D7: serve lesson images through our own domain (lane not scheduled yet).
- [ ] **RESIL-R26** admin MFA runs browser → Supabase. Owner D7: no Supabase custom domain now (stays as is; revisit only with the owner).
- [ ] **RESIL-R27** no HSTS on production while the security doc says it is set. Owner D8: built in RESIL-ACCESS — header in `next.config.ts`, `max-age=31536000`, no `includeSubDomains`, no `preload`.
- [ ] **RESIL-R28** heavy dynamic routes have no loading UI.
- [ ] **RESIL-R29** two Auth round trips one after the other per signed-in navigation.
- [ ] **RESIL-R30** auth submit can be tapped again while pending (lane AUTH-NETWORK).
- [ ] **RESIL-R31** a failed option image in a mock has no retry.
- [ ] **RESIL-R32** mock result page: a DB error reads as "Evaluation Not Available".
- [ ] **RESIL-R33** API routes leak `err.message` and answer refusals as 500 — FLAG (battles, adaptive) + community.
- [ ] **RESIL-R34** no `app/global-error.tsx`.
- [ ] **RESIL-R35** exam logo badge has no onError fallback.
- [ ] **RESIL-R36** certificate check says "Not Found" during an outage — FLAG (LIVE_TESTS off).
- [ ] **RESIL-R37** live-test player: failed saves only show "offline", no retry — FLAG (LIVE_TESTS off; fix before enabling).
- [ ] **RESIL-AI-DEAD** dead AI provider code (gemini-provider + orchestrator, and their phase3e scripts). Owner D9: delete, in RESIL-ACCESS.

## AUTH-RESIL (owner, 2026-12-31 — RESILIENCE-AUDIT D5 + D6): auth e-mail sends and code limits under failure (BUILT 31 Dec, local on feat/auth-resil in C:/cl-auth-resil; code + config only, no migration, no DB action; push on "release" after UI-0, then ONE live dispatch (auth))

- **R23 (D5):** keep the neutral "sent" message (anti-enumeration). A temporary send failure shows one generic message for
  every e-mail: "couldn't send right now, try again in a few minutes" — identical for known and unknown e-mails. No
  refund of a used code try (no DB function change).
- **R24 (D6):** code / OTP rate limit keyed per hashed e-mail (strict) AND per IP (looser), so a shared hostel / college
  NAT or mobile CGNAT address no longer locks out everyone behind it. Auth lane → its gates + one live dispatch.
- **Built (owner OK 31 Dec):** "We couldn't send the email right now. Try again in a few minutes." (`send-failed`) on the
  reset request and the code resend ONLY when Supabase was not reached — network, timeout, status 0, 502, 503
  (`isSendOutage` in `lib/auth/otp-attempts.ts`). A 500 (Supabase Auth's mail-server failure, given only for an address
  with an account) and a 504 keep the neutral success answer, so the answer never depends on the address. No new code →
  the try count does not start again; a used try is never refunded. Limits (Workers Rate Limiting, `wrangler.jsonc`):
  per e-mail check 10 / send 3, per IP check 100 / send 30, all per 60 s; the e-mail key is an HMAC of the trimmed,
  lower-cased address with the existing `OTP_COUNTER_HMAC_KEY` (one key for both kinds); missing binding = refuse,
  limiter outage = allow (unchanged). The two new bindings (`OTP_VERIFY_EMAIL_LIMITER` 1863, `OTP_SEND_EMAIL_LIMITER`
  1864) deploy with the Worker from `wrangler.jsonc`; nothing to create in the Cloudflare dashboard.
- **Gates (owner named OK 31 Dec):** OTP-ATTEMPT-LIMIT L-8 (e-mail limiters) + L-11 (four limiters); EMAIL-OTP E-3 split;
  SIGNIN-REDESIGN-1 fingerprints actions.ts 209de86256b63819 → de3573b27be1554d, otp-actions.ts 50e11495b7873e8f →
  b786399d920b7d40, otp-attempts.ts 05e6c799c3523095 → 866ebcf95e9f57cd, messages.ts bb34233a73f554a8 →
  22a483236a746b4f; new gate AUTH-RESIL (`scripts/test_auth_resil.cjs`, 7 checks, 25 negative controls) in the CI
  offline list + `ci-speed1-gate-pin.json`.

## AUTH-SIGNUP-ENUM (owner, 2026-12-31 — from AUTH-RESIL Step 0): sign-up answers "Something went wrong" on a provider 500 (CLOSED 1 Jan 2027)

During a mail outage Supabase Auth answers a NEW address's sign-up with a 500 ("Error sending confirmation email") but an
already-registered address with the normal obfuscated success (no mail is sent), so `signupAction` shows "generic" for
one and "check your e-mail" for the other — that reveals which addresses have an account. Same rule as AUTH-RESIL D5:
only "Supabase not reached" (network / timeout / 0 / 502 / 503) may differ from the success answer, and then identically
for every address. Auth lane → its gates + one live dispatch.
- **Built (owner OK 1 Jan 2027, D1–D3):** `signupAction` only. D1 not reached (network / timeout / 0 / 502 / 503) →
  "send-failed" for every address, no count reset; 500 / 504 → the normal "check your e-mail" answer. D2 of the 429s only
  `over_request_rate_limit` (per IP, before the address) still says "too many attempts"; `over_email_send_rate_limit` and
  a 429 without a code are answered success-shaped (that limit fires only for an address a mail would go to: two sign-ups
  of one address within 60 s told a new address from an existing account). D3 the try count starts on every "check your
  e-mail" answer (the AUTH-RESIL rule). Gate: AUTH-RESIL A-8.
- **CLOSED 1 Jan 2027:** main+prod bf42231b (push CI 53157922480 green on attempt 2 after a server-checks JS-heap OOM on
  attempt 1; deploy 53160690238 attempt 1: staged smoke 59 / post-promotion smoke 57 passed, 19,002 KiB, startup 31 ms);
  live dispatch 53161660880 green on attempt 1 (admin_mfa=true, 0 FAIL lines). Signup route 123,140 B of 125,440.


## CI-BUILD-HEAP-OOM (1 Jan 2027 — from AUTH-SIGNUP-ENUM; OPEN, separate small lane; not blocking per SPEED-RULES-1)

`next build` in CI dies at V8's default ~2 GB heap (`FATAL ERROR: Reached heap limit`, worker SIGABRT, run-quiet
`diag CRASH:UNKNOWN`) while the runner still has ~12 GB free (build-diag: total 15,702 MB, min free 12,056 MB). Seen:
push 53157922480 server-checks SC-BUILD attempt 1 on bf42231b (attempt 2 green, same commit); AUTH-RESIL dispatch
53033103439 live-build attempt 1; TM-1a dispatch 53129985862 live-build crash on attempt 1 (cause not read). Also local:
SC-BUILD OOM on cc1631c1 (AUTH-SIGNUP-ENUM, machine busy). To do: read the TM-1a log, then give the CI build steps an
explicit heap (e.g. `--max-old-space-size` well under the runner's RAM) and make run-quiet report `OOM` instead of
`CRASH:UNKNOWN` when the log holds the V8 heap-limit line.

## AUTH-429-ENUM (owner, 2027-01-01 — from AUTH-SIGNUP-ENUM Step 0, D4): reset request and code resend tell a known address by its 429 (OPEN; separate small lane)

Supabase answers `over_email_send_rate_limit` (per address, one mail per 60 s; also the project's mail quota) only when it
would send a mail. The reset request (`forgotPasswordAction`) and the code resend (`resendCodeAction`, both kinds) map
every 429 to "rate-limited": a second request for the same address within 60 s says "too many attempts" for a known
address (reset) or an unconfirmed sign-up (resend) but "check your e-mail" / "resent" for an unknown one. Fix as in
AUTH-SIGNUP-ENUM D2: only the per-IP `over_request_rate_limit` and our own Cloudflare limiters (decided before Supabase)
stay "rate-limited"; the per-address 429 is answered success-shaped. Changes `actions.ts` and `otp-actions.ts` (pinned
fingerprints: named OK) and the AUTH-RESIL A-2 / A-3 expectations; auth lane → one live dispatch.


## AUTH-TIMING-ENUM (owner, 2027-01-01 — from AUTH-SIGNUP-ENUM Step 0; LOW priority): response time tells a known address (OPEN)

Supabase answers a sign-up for an address with a confirmed account (no mail sent) faster than one for a new address (a
mail is sent before it answers); the reset request the other way round. The answers are identical, the time is not.
Not fixable by the answer text; options are a minimum response time on the e-mail sending actions or sending mail
asynchronously on the Supabase side. Measure first (prod anonymous timing is not allowed from a lane: fixture or owner).


## GATE-RESOLVER-FLAKE (owner, 2026-12-31 — from AUTH-RESIL): gate module resolvers treat any fs error as "missing" (BUILT 1 Jan 2027 in CI-HYGIENE-2, local on ci/ci-hygiene-2; ships on "release")

**BUILT (CI-HYGIENE-2, owner D1 as changed 1 Jan 2027):** new helper `scripts/lib/fs-strict.cjs` — `existsStrict(p)`
(false ONLY on ENOENT / ENOTDIR; EBUSY / EPERM / EACCES → one retry after 100 ms, then an Error naming the real code;
any other code → that Error at once) and `renameStrict(from, to)` (same single retry). Converted now, ONLY the two sites
that flaked: the AUTH-UX-1 resolver (`scripts/test_auth_ux1.cjs` loadTs) and the rollback-chain temp-file rename
(`scripts/db/rollback-chain.cjs`, the second case: ROLLBACK-CHAIN-PROBE-SAFE check A, EPERM on the `.probe-tmp` rename
under load, offline list on d3422511, 287/288 once). New gate FS-STRICT (`scripts/test_fs_strict.cjs`, 7 checks, 6
negative controls) in the CI offline list. The other ~64 resolver files (58 `.find((c) => fs.existsSync(...))` + 8
`const exists = (rel) => fs.existsSync(...)`) stay as they are.
**RULE (owner, 1 Jan 2027): a lane that edits a resolver file converts it to `existsStrict`** (require
`scripts/lib/fs-strict.cjs`; and add the file to FS-STRICT F-6 if the lane wants it pinned).

On the AUTH-RESIL rebased tree (30eb7db1, machine busy with two other lanes' heavy jobs) AUTH-UX-1 exited 1 once (8/10):
A-1 `unresolved @/components/auth/script-blocks`, A-2 `unresolved @/components/auth/use-captcha-gate` — both files
present and untouched; the re-run passed 10/10. Cause: the harness resolver (`scripts/test_auth_ux1.cjs` loadTs, and
the same pattern in other TS-transpiling gates) uses `fs.existsSync`, which returns false on ANY fs error (EBUSY / EPERM
from antivirus or load), not only ENOENT. Owner accepted it as transient (kept log: AUTH-RESIL scratch
`gates-rebased/AUTH-UX-1-run1-exit1.log`). Fix: resolvers distinguish "missing" (ENOENT) from fs errors — retry once on
EBUSY/EPERM, otherwise report the real error code instead of "unresolved". Offline-only; #175 still applies (a failing
auth/security gate = stop and ask before any re-run).

## UI-0 FOUNDATION (owner, 2026-12-31): student shell (Today · Practice · Mocks · Learn), (focus) group, shared student pieces (BUILT, local on feat/ui-0-foundation in C:/cl-ui-0; push only on "release", code only, no dispatch; after RESIL-ACCESS part 1 is on main)

- Owner 31 Dec: named OK for the six existing-gate updates (NAV-1, ADMIN-SHELL-1, COURSE-UX-1 U-1e, COINS-FREEZE CF-06,
  BRAND-ICONS-1 B-4, LEARN-CANONICAL-L2 L2-11); root CSS cap 41,984 → 40,448 B (measured 40,275 B).
- Login budget: every route grew +21 B (shared webpack runtime after three session routes moved to (focus)); /auth/login
  went 4 B over its cap on the laptop. Owner: option 1, measured ONCE after the rebase onto RESIL-ACCESS part 1 — raise only
  /auth/login and /auth/signup (and any route over solely by that shared shift) to the next 512 B step above the measured
  size, max +1,024 B per route; anything else over = stop.
- Outcome 1 Jan 2027 (rebased on e338ad4e, same-folder build): RESIL-ACCESS's raised caps already cover it — NO raise.
  Shared shift now +19 B. /auth/login 124,440 of 124,928; signup 125,255 of 125,440; forgot-password 120,400 of 120,832;
  css:/layout 40,300 of 40,448; /mock-tests 125,741 → 125,401 (cards hidden).

## UI-ROOT-CSS-HEADROOM (owner, 2027-01-01 — after UI-0): later UI lanes add styles only in route-level CSS

- After UI-0 the root CSS (css:/layout) is 40,300 B against its new 40,448 B cap: 148 B left. Every byte there loads on
  every page.
- Rule for UI-1 onward: new styles go in route-level CSS (a CSS module or a stylesheet imported by that route's layout or
  page), never in the root stylesheet or as new utility classes used by the shell. Raising css:/layout needs the owner's
  named OK with exact before/after. UI0-ROOT-CSS and ROUTE-JS-BUDGET hold the cap.

## UI-0-MOCK-HUB-GAP → UI-3 (owner, 2026-12-31 — found in UI-0 fixture screenshots; pre-existing, not changed)

- The signed-out /mock-tests page shows a large empty gap above "Start preparing today" on phones (360 px). It is on main
  (966f0d07) before UI-0 too. Fix in UI-3 (mock hub).

## UI-0-MEMORY-LOCK-FIXTURE-500 → UI-6 (owner, 2026-12-31 — found in UI-0 fixture screenshots; fake-DB gap, not changed)

- /memory-lock/session answers HTTP 500 in the fixture build (fake Supabase), before and after UI-0 alike. The fake does not
  model what the session reads. Fix in UI-6 (fixture model).

## DATE-BOUNDARY-GATES (owner, 2027-01-01 — from AUTH-RESIL): gates that compare IST "today" with displayed dates break on month/year/day boundaries (BUILT 1 Jan 2027 in CI-HYGIENE-2, local on ci/ci-hygiene-2; ships on "release")

**BUILT (CI-HYGIENE-2, owner D2 1 Jan 2027):** fixed-clock preload `scripts/lib/fixed-clock.cjs` (test tooling only:
`node -r ./scripts/lib/fixed-clock.cjs <gate>` with `CL_FIXED_NOW=<ISO …Z>`; Date.now() / new Date() / Date() start there
and run on at real speed; a value that is not a real ISO instant ending in Z refuses, exit 2). New gate DATE-BOUNDARY
(`scripts/test_date_boundary.cjs`, 6 checks, 4 negative controls) runs CA-8-3 and MEMORY-LOCK-F5 at 2027-01-31T17:59Z
(31 Jan 23:29 IST), 2027-01-31T18:31Z (1 Feb 00:01 IST), 2026-12-31T17:59Z (31 Dec 23:29 IST) and 2026-12-31T18:31Z
(1 Jan 00:01 IST), each under TZ=UTC and TZ=Asia/Kolkata; a control proves the pre-fix CA-8-3 guard fails at 1 Feb.
Scan result (Step 0): those two are the offline gates whose rendered code reads the real clock for IST-day logic; the
live gates (ONBOARD1-C, ONBOARD-FIX1-B, MOCK-RULES-2A, PAY1-P1) compute "today" in SQL from the database clock (no
fixed clock possible there; consistent with the app); CA-ROUTES uses the UTC day, never ahead of the IST day (harmless).
**Correction (owner D2):** `targets-castudent.cjs:56` is NOT the same bug. That target opens `/dashboard` without `?ca`,
so the card draws TODAY's month (`ca-today-card.tsx`: date = today), and guarding on today's month is right there.
Left unchanged.

AUTH-RESIL push run 53020126031 (main e338ad4e, 1 Jan 2027 00:23 IST) went red on CA-8-3 R-4 only ("future day is not
a link"): the test guarded on TODAY's month, but the card draws D's month (D = yesterday, IST), so on the 1st of every
month tomorrow is not on the calendar; deploy skipped, prod stayed 1fc4869a. Fixed forward (owner named OK): guard on
D's month. Scan every gate that compares IST "today" (or UTC "now") with a displayed date — month / year / day and the
18:30Z IST-vs-UTC day boundary — and add a fixed-clock test mode (e.g. an injectable now / `--today=YYYY-MM-DD`) so
the boundary cases (1st of month, 1 Jan, 18:29Z / 18:31Z) run on every push, not only on the day they happen.
Same pattern, found by UI-2 (owner 1 Jan 2027): `scripts/fixtures/screenshots/targets-castudent.cjs:56` guards its
"a future day is not a link" check on `today`'s month (`fut.slice(0, 7) === today.slice(0, 7)`) — the screenshot target
breaks on the 1st of every month the same way (not in the offline list).


## LIVE-BUILD-HEAP (2027-01-01 — from AUTH-RESIL dispatch 53033103439): the live-build job's `next build` hit the V8 heap limit once (BUILT 1 Jan 2027 in CI-HYGIENE-2, local on ci/ci-hygiene-2; ships on "release", then ONE live dispatch)

Attempt 1 of dispatch 53033103439 (a548ddd0): live-build "Production build" died with `FATAL ERROR: Reached heap limit …
JavaScript heap out of memory` at ~2,020 MB (build-diag CRASH:UNKNOWN; runner free memory min 12,143 MB); the `--failed`
rerun built and went green. **BUILT (owner D3):** the four identical "Production build (summary only)" steps in
`ci-gates.yml` (live-build + the three cache-miss fallbacks in the live jobs, which CI-COST-1 F3-2/F3-3 keep identical)
run with `NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=4096`; CI-COST-1's `BUILD_STEP` literal re-pinned
(owner named OK). build-diag (`run-quiet.cjs` crashToken) now names a V8 heap OOM `CRASH:HeapOutOfMemory` (+ one
self-test row). Proof: the one live dispatch after the push (live-build runs only there).

**Merged here: CI-BUILD-HEAP (from UI-0b ICONS, 1 Jan 2027; its note f99d3019 on docs/ui-0b-backlog-build-oom).** Push run
53141512827 (cd6a0000) attempt 1: server-checks SC-BUILD exit 1, a V8 heap crash at ~2,018 MB ("Ineffective mark-compacts
near heap limit", a Next.js build worker got SIGABRT) with 12 GB free on the runner; attempt 2 (failed job only) green,
deploy 53144303207 green. The same crash hit 2 of 3 local builds of cd6a0000 and 1 of 2 of 6b9e1611 (exit 134) — every
build sits near the 2 GB default. **D3 widened (owner, 1 Jan 2027):** the server-checks build (`SC-BUILD`) gets the same
`--max-old-space-size=4096`, and the two OpenNext worker-probe builds (`ci-gates.yml` worker-probe and `prepush.yml`,
"Build the worker as the deploy does") get a step-level `NODE_OPTIONS: --max-old-space-size=4096`. Pin touched:
ROUTE-BUDGET-STABLE-KEY K-7 control "step-level override in server-checks" anchors on the SC-BUILD NODE_OPTIONS line;
re-anchored at `ci-server-action-key.cjs:201` to the new line (owner named OK, 1 Jan 2027). Not changed: the laptop's
`server-checks-local.cjs` (7.5 GB machine needs its own limit) — open.

## DEPLOY-BUILD-HEAP (owner, 2027-01-01 — from CI-HYGIENE-2): the deploy workflow's OpenNext build keeps the default heap (OPEN; act only if it OOMs)

`cloudflare-deploy.yml` "Build (OpenNext for Cloudflare) at a short path" is deliberately NOT changed by CI-HYGIENE-2
(owner). Add `NODE_OPTIONS: --max-old-space-size=4096` to that step (step-level `env:`, as in the two probe builds) only
if a deploy build ever runs out of heap (`CRASH:HeapOutOfMemory` / "JavaScript heap out of memory" in the deploy log).
DEPLOY-GATE-1 pins that workflow's build step: check it in the same change.

## DB-SCRIPT-QUARANTINE (owner, 2027-01-01 — from TOPIC-MASTERY-1): old apply / migration-runner scripts must refuse by design (BUILT 1 Jan 2027 in CI-HYGIENE-2, local on ci/ci-hygiene-2; ships on "release")

On 31 Dec 2026 the TOPIC-MASTERY-1 lane started `scripts/apply_learning_migrations_53_56.cjs` by mistake; it stopped only
because the worktree had no `.env.local`. **BUILT (owner D4 as changed, 1 Jan 2027): the 11 old runners are DELETED**
(git keeps their history): `apply_learning_migrations_53_56.cjs`, `apply_migration48.cjs` … `51`, `apply_migration57.cjs`
… `61`, `run_migration_62.cjs` (Step 0: no workflow, package script or other script ran them; the sweep found no other
runner). Migrations run ONLY through `scripts/db/apply-migration.cjs`. New gate DB-SCRIPT-QUARANTINE
(`scripts/test_db_script_quarantine.cjs`, 4 checks, 20 negative controls): no file named apply_migration* /
apply-migration* / run_migration* / run-migration* / apply_learning_migrations* (any case or extension) anywhere but
`scripts/db/apply-migration.cjs`, tracked or only on disk under scripts/; the 11 stay deleted; no workflow or package
script calls another runner. (TOPIC-MASTERY-1's OPEN item of the same name, at the top of this file, is marked DONE by this lane.)

## FOOTER-1-PAGES-PREEXISTING (owner, 2027-01-01 — from UI-2 EXAM CONSOLE): the FOOTER-1 fixture page check fails 26 checks on unmodified main (OPEN; separate small lane)

`scripts/live/test_footer1_pages.cjs` (by hand on an EXAM_UX_FIXTURE=1 build, not in CI) gives 167/193 on unmodified
main 79cfbfd6 and the same 26 FAIL lines on the UI-2 branch (identical set, diffed): G-3 "switch shown" on `/` and `/hi`
at every viewport (the language switch the check expects is not found), G-1 / G-3 / G-4 on `/auth/login` (the page now
has the AUTH-FRAME-1 auth footer, not THE public footer the check expects) and G-4 `/learn 500` (no database in a
fixture build). The page check is stale against AUTH-FRAME-1 / the current footer, not a product bug as far as seen.
Fix: bring the page check up to date (auth footer on `/auth/*`, current switch markup, skip DB routes or use the
fixture), then 193/193 on a fixture build. Offline only, no gate pin changes expected beyond this script.


## CA-8.3 (owner brief, 2026-12-30 — mockup "Current Affairs (review-first)"): student Current Affairs pages + SEO (BUILT + owner changes 30 Dec, local on feat/ca-8-3 in C:/cl-ca-8-3; code only, no migration; push only on "release"; UI + public reads → no dispatch under SPEED-RULES-1 unless the owner says otherwise)

Built: dashboard card "Today's Current Affairs" (date pill + calendar: dots = days with published stories, future days
disabled, India time; `?ca=YYYY-MM-DD` picks a past day); day page `/current-affairs/date/<date>` (category chips,
search, Daily 10Q banner only when the quiz exists, previous / next day, month page); story page `/current-affairs/<slug>`
(Verified, key points, key facts table, exams, sources with tier, lesson / daily quiz / practice links, Report an error); separate "Nothing published for …" and "Couldn't load
stories" states (a failed read is never shown as empty). SEO: titles / descriptions, canonical, NewsArticle (dateModified
= the current published version, datePublished = the first), BreadcrumbList, ItemList, a generated share image per
story, internal links, noindex for empty / failed / invalid days; drafts are never rendered or listed (public client +
RLS, PUBLISHED article + pointer + PUBLISHED version re-checked in code). Hub: calendar + ItemList + breadcrumbs added.

Checks (local, 30 Dec): OFFLINE-LOCAL 281/281 (on f618431e; re-run on the final HEAD before any push), CA-8-3 19/19
(negative controls: draft never rendered / indexed, empty day noindex, structured-data shape, canonical, states),
tsc clean, lint clean on changed files, SERVER-CHECKS-LOCAL 10/10 (c4049714). Route JS vs a same-folder build of
origin/main 9781bc75: story 114,681 → 106,470 B, day 112,532 → 107,827 B, hub +24 B, every other route +8 B (webpack
runtime), root CSS 41,471 → 41,463 B (cap 41,984). Fixture E2E + screenshots (390 + 1440): 9 targets, all assertions
pass; shots outside the repo.

Found and fixed on the way: (1) the CA-5 hub reads trusted RLS alone for the pointed-to version (a PUBLISHED article
pointing at a DRAFT version showed in the fixture; live RLS hides it). CurrentAffairsService now checks
version.status in code and every SQL read adds `AND v.status = 'PUBLISHED'`. (2) A client import of the SEO builders
pulled siteConfig into the exam consoles (+439 B, /live-tests/[slug]/take over its cap); the URL helpers moved to
student-view, and CA-8-3 now blocks SEO imports in client components.

Owner 30 Dec (named OK, #175) — applied in 9ee2e7b5:
- CA-8-3 added to the CI offline list exactly as proposed: `.github/workflows/ci-gates.yml` offline step
  `          q CA-8-3 node scripts/test_ca8_3.cjs || fail=1` (after CA75-RESILIENCE); `scripts/ci/ci-speed1-gate-pin.json`
  "offline_added": `…"PASSAGE-GROUPS-P2B",\n  "CA-8-3"\n ],`. CI-SPEED1-B: offline 280 → 281 pinned, passes.
- "Save to revise" removed until CA-8.4 wires it (no disabled / coming-soon control); the gate asserts its absence.
- Dashboard card hidden until at least one story is published (CurrentAffairsStudentService.hasAnyPublished: the
  same isolation rule, paged; a failed check also hides it). Once stories exist, an empty day keeps the empty state
  inside the card; the day page keeps its own empty state.
- Hub category counts (CA-5 getHubData) use the current-version-PUBLISHED rule on both paths: the SQL count joins the
  published version + `v.status = 'PUBLISHED'`; the Supabase fallback embeds the version status, is paged past the
  1,000-row cap and never keeps a partial count. Gate checks HUB + N-7.
- Mockup differences accepted (existing URLs, font sizes, tag colour). Share + Monthly PDF move to CA-8.5.

Checks after the changes (HEAD 9ee2e7b5, 30 Dec): CA-8-3 22/22 (new: hidden-card cases, HUB, N-6 + N-7 negative
controls), OFFLINE-LOCAL 282/282 (1,276 s), SERVER-CHECKS-LOCAL 10/10, ROUTE-JS-BUDGET PASS 102 routes (CA routes
+1 B vs the previous run, root CSS 41,463 B of 41,984; tightest login 24 B left), tsc + lint clean. Fixture E2E: 11
targets / 22 shots, all assertions pass (new: nothing published → no card; every read fails → no card; only the day
read fails → "Couldn't load"; hub National chip counts 1, not 2).

Next: screenshot OK from the owner, then "release". Push only when no other lane is pushing (after SCHEDULE-WATCH).
UI + public reads → no dispatch under SPEED-RULES-1 (no gate needs live proof).
- Report an error → support ticket form when SUPPORT_TICKETS_ENABLED, otherwise an e-mail link to support.
- The roadmap "Current Affairs plan (owner decisions 30 Dec 2026)" was not found in the repo; built from the brief and
  the mockup.

## SCHEDULE-WATCH (owner priority, 2026-12-29 — before payments go-live): alert when a scheduled workflow does not run (APPROVED 30 Dec, ships on this "release")

**30 Dec owner OK (#175):** approved exactly — the new `schedule-watch.yml`, the +1 offline line in `ci-gates.yml`, and
"SCHEDULE-WATCH" in `ci-speed1-gate-pin.json` `offline_added`. D1 yes (payments entries follow their switches), D2 8 h,
D3 yes (fail only on a new problem), D5 yes (also runs after every ci-gates run on main); D4 (watcher outside GitHub)
later, with CRON-TO-CF. No live dispatch (CI-only).

**30 Dec build:** `docs/ops/SCHEDULE_WATCH.md` (Step 0 + build + decisions D1–D5).
- The windows live in `scripts/ci/schedule-watch.json`; the watcher is `scripts/ci/schedule-watch.cjs`; the gate is
  SCHEDULE-WATCH.
- `schedule-watch.yml` runs hourly and also on every ci-gates completion on main, because GitHub's scheduler is the
  thing that fails.
- Measured: reconcile and emails get only ~4 scheduled runs a day here, so their 2 h / 3 h windows are watched only
  while their switches are on (D1).
- The original idea of a watcher outside GitHub remains D4, together with CRON-TO-CF.

On 28/29 Dec 2026 GitHub delayed or dropped all four scheduled workflows, with no error anywhere.

Correction, 29 Dec 04:40Z: the daily ones were late, not dropped, as first reported.
- **ci-gates nightly** (`0 21 * * *`): the 28 Dec 21:00Z slot ran as run 52440052900, created 03:19:42Z (6 h 20 min
  late). It then skipped its live gates by design (NIGHTLY-SKIP: c0ab0885 had passed dispatch 52433021620 1.1 h earlier).
  The `on:` block is unchanged since b9037390.
- **account-erase** (`30 21 * * *`): the slot ran at 03:53:04Z (6 h 23 min late).
- **payments-reconcile** (`*/15 * * * *`): no run between 14:52Z and 00:06Z (about 37 slots). GitHub never catches up
  on a frequent cron's missed slots.
- **payments-emails** (`7 * * * *`): no run between 18:53Z and 02:18Z (7 slots).

GitHub's normal delays are already large: the ci-gates nightly has started 3–12 h after 21:00Z. Fix: a watcher that
alerts the owner when any of the four has no run within its expected window. The window is per workflow, from its
measured delays: e.g. the nightly within ~6 h, account-erase within ~6 h, reconcile and emails within ~2 h. The watcher
must not be a GitHub schedule itself, or it would be dropped with the others: e.g. a Cloudflare Cron Trigger that
checks the GitHub API and alerts through the existing alert channel. Payments rely on reconcile and emails, so this
must land before payments go-live. Workflow / alert change → named OK.

## WORKER-SIZE-PREPUSH (owner, 2026-12-28 — from the MOCK-RULES 2a release): catch worker-size failures before the push (RELEASED 2026-12-31: main+prod 01e34ef4; A3 BUILT local — push after UI-0, on "release")

**31 Dec 2026 (RESIL-ACCESS):** second time. Push 635120df passed the offline list (286/286), the server checks and push CI (52950872352), then deploy 52953166815 failed WORKER-SIZE-RATCHET: `route-entries` 8584 KiB > 8172 + slack (8581); main ef08f200 was at 8577. Production stayed on ef08f20 while main moved ahead, and every lane behind it was frozen until the fix-forward. Owner raised the pin to 8584 (named OK) and marked this item URGENT.

**Step 0 (31 Dec, read-only):** push CI already ran the ratchet (ci-gates `worker-probe`, since 19 Dec), but only on main
and 2–5 KiB under the deploy: on 6 commits route-entries read 2–3 KiB low, server-chunks 0–1 KiB. Both misses passed the
probe at exactly the limit — 33f0fa0f server-chunks 4842 (deploy 4843), 635120df route-entries 8581 (deploy 8584, run
52953166815). Cause: the probe's fake Supabase URL (27 chars) vs production's 40; Next inlines it per route entry.
**Owner 31 Dec: build A + B + C; rule change PREPUSH (prepush/<lane> without "release"; main always needs "release").**
- **A1** (named OK, exactly 3 lines): worker-probe env + `worker-probe.cjs:144` → `https://cl0000000000.ciblackhole.invalid`
  (40 chars); DEPLOY-GATE-1 `:127` regex. **A2** deploy step PROBE-URL-LENGTH (`scripts/ci/probe-url-length.cjs`, PASS / FAIL
  only, never the value or its length; blocks before the build) + DEPLOY-GATE-1 G-21 (+7 negative controls).
- **B** WORKER-SIZE-RATCHET `WARN` within 32 KiB of a limit (pin + slack), info only, exit code unchanged; self-test +6
  cases, WORKER-SIZE-TRIM T-3 asserts it directly.
- **C** `.github/workflows/prepush.yml` (push to `prepush/**` only; copies of ci-gates' scope + worker-probe under the check
  names prepush-scope / prepush-worker-probe — never a name the deploy waits for; group per branch) + `scripts/ci/prepush.cjs`
  (pushes only refs/heads/prepush/<lane>, waits, prints the size lines, deletes the branch after green) + DEPLOY-GATE-1 G-22
  (+19 negative controls). A separate workflow, not a ci-gates trigger: pre-promotion takes the newest check run per NAME
  for a sha from any workflow, so ci-gates on prepush/** would put skipped offline / server-checks runs on the same sha.
- **Proof still open:** the next code release's push-CI numbers must equal its deploy's to the KiB (A); first live prepush run (C).
- **Released 31 Dec** (owner "release" after CA-PREPUBLISH green): offline 287/287; main 79cfbfd6 → 01e34ef4; push CI
  52994569293 green, deploy 52997630193 green (PROBE-URL-LENGTH PASS), /api/health 01e34ef. **C proven:** prepush run
  52993316954 green (scope + worker-probe only; no ci-gates / deploy run on the branch; branch deleted after green).
  **A not proven:** same commit, probe vs deploy — route-entries 8582 vs 8584, server-chunks 4964 vs 4965, total 18912 vs
  18914 KiB (prepush read server-chunks 4965). The URL fix closed ~1 of 3 KiB. Remaining cause: the probe's other inlined
  public values differ from production (anon / publishable key are short placeholders; Google client id and Turnstile
  site key are not set). **A3 (needs named OK):** probe values of production length for those four, and PROBE-URL-LENGTH
  compares every NEXT_PUBLIC_* the deploy sets (PASS / FAIL only).
- **Owner 31 Dec — proof A redefined:** push CI vs deploy within **±1 KiB per bucket** (build noise accepted: on 01e34ef4
  prepush and push CI built the same commit and read server-chunks 4965 / 4964).
- **A3 BUILT 31 Dec (owner named OK):** the worker-probe job (ci-gates.yml + prepush.yml) sets obvious-fake literals of
  production's length for NEXT_PUBLIC_SUPABASE_ANON_KEY / _PUBLISHABLE_KEY (`ci-fake-…`), NEXT_PUBLIC_GOOGLE_CLIENT_ID and
  NEXT_PUBLIC_TURNSTILE_SITE_KEY (`ci-fake-…` ending `.invalid`, which the app reads as malformed — Google and captcha
  stay off in the probe, as before). Lengths from the local .env.local (same project); Google + Turnstile match the
  production pages verbatim, the Supabase keys are not on signed-out pages (the deploy step is the check). Only the
  Supabase keys are inlined (`process.env.NEXT_PUBLIC_*`); Google / Turnstile are read through an `env` argument.
  PROBE-URL-LENGTH now compares every NEXT_PUBLIC_* of the deploy job (names only in its line); DEPLOY-GATE-1 G-21 +16
  negative controls (old 7 replaced; 205 in all). A wrong length stops the deploy before the build (production untouched).
- **Watcher lesson:** a deploy watcher takes the newest cloudflare-deploy run that actually ran — a dispatch's
  workflow_run adds a `skipped` run on the same sha.

The original note (28 Dec):

The MOCK-RULES 2a push (main 33f0fa0f) passed the offline list, the server checks and push CI. Its deploy (run
52349614098) then failed WORKER-SIZE-RATCHET: `server-chunks` 4843 KiB, 1 KiB over the pin plus slack (4842). The ratchet
runs only in `cloudflare-deploy.yml`, after the push, so a size failure is found when main has already moved and production
lags behind it. Fix: run `scripts/ci/worker-size-ratchet.cjs` (and WORKER-SIZE) in push CI, after the OpenNext build that CI
already has, or in a local pre-push step on the OpenNext build, mind HEAVY-LOCK. Also add a warning when a bucket comes
within 32 KiB of its limit. Gate change → named OK.

## MOCK-KIND-DEFAULT-DROP (owner, 2026-12-28 — from MOCK-RULES 2a, option 1): drop 193's temporary DEFAULT 'OTHER' on mock_templates.mock_kind (OPEN; not now)

193 adds `mock_kind` NOT NULL with a **temporary** `DEFAULT 'OTHER'`, set only after the explicit backfill check. The
default exists so that main's writers, which do not name the kind, keep working between the apply and the deploy
(report `docs/ops/MOCK_RULES_2_STEP0.md` §11.11–11.12). When to do it: every writer on production names the kind (MOCK-RULES2A
K-03 / K-04 green on main). Do it in a small migration of its own (`ALTER COLUMN mock_kind DROP DEFAULT`), with its own
DB window: backup, TLS, `--pre` (MOCK-RULES2A-LIVE M-1 expects the default back to NULL; K-02 changes with it), dry run.
After the 193 release, count the templates that got OTHER from the default during the gap (expected 0). Any found are
checked by the owner before the drop.

## CA-QUIZ-TEMPLATE-FK (found 2026-12-28 in MOCK-RULES 2a, writer proof; not changed): the CA daily quiz cannot create its template (OPEN)

`services/current-affairs-daily-quiz.service.ts` (insert near line 409) sets `exam_cycle_id` and `pattern_id` to the
**exam id**. The insert fails `mock_templates_exam_cycle_id_fkey` (23503) on production today. It failed before and after
193 alike, in the rolled-back writer proof on main 1c519f47 (§11.12). Production has no CA quiz template yet (8 templates,
none CA). The 2a lane only adds `mock_kind: 'CA10'` there and keeps the bug. Fix in a small lane: use the exam's real
cycle and pattern (or create them), with an offline gate that rejects an exam id in a cycle or pattern column and a live
check that the insert succeeds. Related: CA-QUIZ-READER-FAILSAFE.

## DAILY-STUDY-PLAN Phase 1 (owner, 2026-12-28 — decisions D1–D8, mockup approved): student "Today's plan" (BUILT, local on feat/daily-study-plan-1; push only on "release" after MOCK-RULES 2a (193) is live; code only → no dispatch)

- Card on /dashboard (replaces the next-step card, D1) + /plan page; rules in `lib/study-plan/plan.ts` only; own-row
  reads in `lib/study-plan/server.ts` (any read error → no plan). Streak header honest (D6). No migration.
- One primary action (owner 28 Dec): only the first open item's Start is primary.
- Pins approved 28 Dec (#175): CA7 NS-01 retired; ONBOARD1 OB-12 next-step assert dropped; CI-SPEED-1-B offline_added
  + DAILY-STUDY-PLAN; SIGNIN-REDESIGN-1 S-5 fingerprint (+ `/plan`); SERVICE-ROLE-RPC-GRANTS next-step call removed.
- Later: Phase 2 (migration: snapshot in user_study_plans / study_plan_items, replaces REC-1 card, week strip);
  Phase 3 (practice / revision count toward the streak; reminders are out of scope, D8).

## STALE-GATES-NOT-IN-CI (owner, 2026-12-28 — found in DAILY-STUDY-PLAN Phase 1; report only, nothing changed)

Two gate scripts fail on main (origin/main 1c519f47) but are **not** in the CI offline list (`ci-gates.yml`), so nothing
runs them and nothing is red:

- `scripts/test_drift1c_features.cjs` (43/46): the 3 NAV checks look for links that moved long ago — the battles nav item
  in the old shell config, a `<Link href="/battles"` on the dashboard page (the battles card has lived in
  `components/dashboard/quick-action-cards.tsx` behind its `battles` prop for a while; main's dashboard has 0 such links),
  and the old admin sidebar entries for /admin/adaptive and /admin/live-tests.
- `scripts/test_ux2bh_honesty.cjs`: stops with ENOENT on `components/premium/premium-hub-view.tsx` (gone from main);
  S-3 fails as a result.

Owner decides: update each to the current files and add it to the CI list, or delete it. Until then, do not count on
either one as a check.

## CA-7.5a (owner, 2026-12-28 — CA-7.5 Step 0 spec approved): Current Affairs retry, honest health, status card, partial-insert clean-up (ACCEPTED 28 Dec; release order DUP-KEY-OPTIONS → COVERAGE-MAPPINGS-PAGING → CA-7.5a: push only after both are live AND the owner says "release"; no own dispatch, the next nightly = live proof)

- **Owner decisions (28 Dec):**
  - **D1:** the October CA-7.5 report is superseded, with a note saying why.
  - **D2:** kill switch = GitHub variable + Worker variable `CA_SYNC_ENABLED`, owner-only, OFF.
  - **D3:** alerts = the GitHub workflow-failure e-mail only.
  - **D4:** every 6 h — changed 28 Dec to every 3 h (see CA-7.5b).
  - **D5:** the CA-7.4/7.5/7.6 suites go to an archive folder, not deleted.
  - **D6:** the ingestion key stays unset; health shows "not used".
  - **D7:** the feed file waits for the owner's confirmation before 7.5b.
  - **D8:** logs are kept 90 days.
- **Built (code only, no migration, nothing scheduled):**
  - `lib/current-affairs/sync-retry.ts`: typed classes only (HTTP status, Postgres / PostgREST code, own codes, network
    code, error name, never the message). 3 attempts, 2 s / 6 s ±20 %, at most 10 s of waiting per run, Retry-After.
  - The sync runner (`services/current-affairs-production-sync.service.ts`):
    - no module memory; per-run metrics only
    - a test-only seam replaces `simulateAmbiguousTimeout`
    - auth / config errors → ABORTED at once, later items SKIPPED
    - a commit followed by a timeout is recognised by checksum (a row that existed before the run stays a duplicate)
    - hard-coded `publishedCount` / `candidateVisibleCount` removed (also from the CA-7.6 report type)
  - **Gate fail-closed** (`createGateDbAdapter`): the five gates no longer read through an adapter that turned every read
    error into "no rows". Before, a failed duplicate read let gate 5 pass. Gates 4 and 5 now count read failures
    (`details.readFailures`) → `GATE_READ_FAILED` (retryable, never a pass). `createDefaultDbAdapter` is unchanged for
    the daily quiz (see CA-QUIZ-READER-FAILSAFE).
  - **Partial-insert fix** (`importDraft` + `lib/current-affairs/import-cleanup.ts`): every child insert's error is checked.
    After a failure, ONLY the article row created by that call is removed, and only while:
    - it is DRAFT, with no pointer and no published_at, and the same author;
    - it has at most v1, which is DRAFT, unreviewed and unpublished;
    - no admin audit row exists for it;
    - the delete repeats the article conditions.

    Any doubt → nothing is deleted (the error answer says REFUSED / FAILED). Error answers carry stage + code, never DB
    text. The old unguarded `delete().eq('id', …)` is gone.
  - **Health:** `GET /api/admin/current-affairs/sync-status` reads the DB for real (count of DRAFT rows with no author,
    newest created_at). It is `no-store` and answers counts and states only. `ingestionGateway: NOT_USED` is healthy;
    the switch is on only for the exact string "true"; a switch that is on before 7.5b → DEGRADED.
  - **Studio card** "Automatic sync": read-only, no button, values "—" while unknown.
  - **Gates:** CA75-RESILIENCE (offline list, 11 checks, 27 negative controls). CA-INGEST-KEY-STATUS updated to
    NOT_USED. The archived suites refuse to run.
- **Bearer import route:** unchanged in 7.5a (no auth change). See CA-BEARER-REMOVE.
- **Evidence on the 3 CA-7.4 drafts (read-only, 28 Dec):**
  - The CA-7.4 suite deleted its own 3 + 1 test articles in its Group 8 clean-up on 2 Oct (its report: baseline 0 →
    peak 4 → 0).
  - 0 rows in all 7 CA tables on 22 Nov (SITEMAP-CA-1).
  - 0 rows at migration 169 (11 Dec): its precondition required 0 articles; it deleted none.
  - 0 rows in all 7 tables and 0 `current_affair` audit rows today (masked count, after CI-DB-WAIT).
  - Which project the October run used cannot be proven from the repo: the suite read the connection string from the
    `.env.local` of the time, with TLS verification off and no ref guard.
- **Release:** UI + service code + gates, no DB, no auth change → offline N/N, green push run, green `cloudflare-deploy`,
  no live dispatch (SPEED-RULES-1).

## CA-7.5b (owner, 2026-12-28 — after CA-7.5a; its migration waits its DB turn after 192/193): run log, scheduled sync, alerts (OPEN; D4 + D7 decided 28 Dec — the exact Pages host still to come from the owner)

- **CA-8.1 (owner brief 30 Dec 2026; this entry's lane, renamed): BUILT on local branch `feat/ca-8-1`, not pushed.**
  - Host given by the owner: `courage-library-news-feed.pages.dev` (D7 below). Migration **195** (194 = PASSAGE-GROUPS
    P2b): `ca_sync_runs` + `ca_sync_items`, rollback `docs/database/rollback/195_rollback.sql`, 195 in EXAM-INTAKE-E2 L-0a.
  - Route `POST /api/cron/ca-sync`, workflow `ca-sync.yml` (every 3 h, `permissions: {}`), runbook
    `docs/ops/CA_SYNC_RUNBOOK.md`, status card reads the run log (no Run button). Both switches stay OFF; the owner turns
    them on (Worker variable, then repo variable, then a dry-run `workflow_dispatch`).
  - Gates: CA75-RESILIENCE R-07..R-13 (offline); CA75-LIVE (`scripts/live/test_ca75_live.cjs`) 14/14 on a throwaway
    local copy (pre-194 backup), with three negative controls. 195 apply + rollback proven locally (data unchanged).
  - Owner 30 Dec (#175, approved exactly): the 4 CA75-RESILIENCE pin lines (7.5a → 8.1); CA75-LIVE in CI (dbtail after
    MOCK-RULES2A-LIVE, `passed` 11 = the default mode's count, estimate 60 s / cap 180 s, class security, group CA-ARTICLES).
    D-TAX yes (single `current-affairs` node). D-CAT: fixed feed allow-list `CA_FEED_CATEGORY_ALLOWLIST` (14 aliases,
    unknown → REJECTED; R-14). Owner correction 30 Dec: + sports→SPORTS, world→INTERNATIONAL (16 aliases). 30-day survey (1–30 Dec, 528
    items): owner #175 added science-technology→SCIENCE_TECH, art-culture→NATIONAL, agriculture→ECONOMY, politiy→NATIONAL,
    banking→ECONOMY (21 aliases); `general` (18) stays REJECTED.
  - DB window 30 Dec (P2b closed, nightly 52656938001 green): backup pre-195-2026-12-30T14-56-43-resilient verified 100%;
    TLS 3/3; `--pre`, one at a time: CA75-LIVE 14/14, a catalogue diff (every function body / policy / table ACL / trigger
    unchanged, SECDEF 162), EXAM-INTAKE-E2 18/18 (L-0a lists 195), SECDEF-RATCHET 8/8, RLS 13/13, CA2-INTAKE, E1, LOGO,
    ONBOARD-FIX-1-B, SEC-HARDEN-167 33/33, RBAC-SWITCH; dry run OK. Owner "go DB" → **195 APPLIED 15:35:17Z** (sha256
    722dc955…); CA75-LIVE default 11/11 (= the CI pin); types +ca_sync_runs/items; the same 9 gates green after the apply;
    SECDEF 162. Rebased onto SCHEDULE-WATCH a65ebc78 (its ca-sync cron entry now mirrors `23 */3 * * *`). Switches OFF.
    Waits for: "release" → push + deploy → one live dispatch.

- **Migration (probably 194):**
  - `ca_sync_runs` + `ca_sync_items` (RLS on, server-only, counts / codes only, kept 90 days);
  - a partial unique index (one RUNNING run);
  - an item key (feed, external id, checksum) for DRAFT_CREATED / REJECTED / DUPLICATE.
- **Code:**
  - `POST /api/cron/ca-sync` (`CRON_SECRET`, production URL only, Worker switch → `skipped` before any read);
  - `ca-sync.yml` every 3 h (owner D4, 28 Dec) behind `vars.CA_SYNC_ENABLED` (probe input; the run fails on ABORTED, so GitHub e-mails the
    owner);
  - health from the run log (last success and age, rejects by gate over 7 days, stale RUNNING);
  - live gate CA75-LIVE with QA-marked rows;
  - one live dispatch.
- **D7 (owner accepted 28 Dec; the exact host is still to come from the owner — do not guess it, do not build the fetch
  before it is in this entry):**
  - The feed repository is **private** (GitHub API, 28 Dec), so a raw GitHub URL would need a token. Not used.
  - Source = the feed's **Cloudflare Pages** site. Host: _pending (owner pastes it)_.
  - **Allow-list:** https only, exactly that host, paths `/latest.json` (primary) and `/date/DDMMYYYY.json` (catch-up:
    today and yesterday, IST); no query, userinfo, port or redirect.
  - **Limits:** 256 KiB per response, at most 100 items per file, 10 s timeout.
  - **Measured 28 Dec:** `latest.json` = 20 items, 25,196 B, covering about 25 h; date files 13–22 KB.
- **Capacity (owner D4, 28 Dec): every 3 h, batch max 5, sequential** → 8 runs × 5 = 40 a day against about 19 new
  items a day. A missed run is caught up by the next one(s) and the date files (today + yesterday, IST).

## CA-BEARER-REMOVE (owner, 2026-12-28 — from CA-7.5a; owner agreed to the recommendation): remove the Bearer path of the CA import route (OPEN; own small lane, auth change → one live dispatch)

`POST /api/admin/current-affairs/import` accepts a Bearer token (`CURRENT_AFFAIRS_INGESTION_KEY` || `INGESTION_SERVICE_SECRET`)
as well as an admin session. Owner D6 keeps the key unset, so that path answers 401 today. No sender exists in the repo,
and the 7.5b sync runs inside the app on `CRON_SECRET`. **Owner decision (28 Dec):** remove the Bearer path (and both key names
from the health check, CA-INGEST-KEY-STATUS follows) in its own small lane. Auth change → one live dispatch. Until then it
stays closed (401).

## CA73-SUITE-LIVE-WRITE (owner, 2026-12-28 — from CA-7.5a): `scripts/test_ca73_real_github_feed_staging.cjs` writes live with TLS off (CLOSED by CA-PREPUBLISH, local: the suite refuses anything but a local database)

Like the archived CA-7.4/7.5/7.6 suites, it connects with TLS verification disabled and writes and deletes one live article.
It is in no gate. Not part of D5, so it was left in `scripts/`. Recommendation: archive it the same way.

## CA-GATE5-EXCLUDE (owner, 2026-12-28 — found in CA-7.5a, not changed): gate 5 ignores excludeArticleId (FIXED in CA-8.2, local on feat/ca-8-2, own commit — the review screen needs it; the strict gate adapter only; ships on "release")

The Supabase adapters (default and the new gate adapter) ignore gate 5's `excludeArticleId`
  (`AND article_id != $2` / `AND a.id != $4`). A re-validation of an existing article (Studio revision / the validate
  route) can see its own checksum or headline as a duplicate. Fix: honour the extra filter. Admin flow change → its own
  lane.
## CA-QUIZ-READER-FAILSAFE (owner, 2026-12-28 — found in CA-7.5a): the daily quiz still treats a failed read as no rows (OPEN; owner: fix in a small lane soon)

`CurrentAffairsDailyQuizService` sends its own SQL through `createDefaultDbAdapter`, which answers no rows for every
query it does not know and for every read error. So a failed read looks like "nothing to quiz on", and its unknown queries
read nothing in production. Left unchanged in 7.5a (only the gates moved to the strict `createGateDbAdapter`). Fix: give
the quiz its own strict reader (typed queries; a read error is an error, never an empty list) with an offline gate and
negative controls.

## COVERAGE-MAPPINGS-PAGING (owner, 2026-12-27/28): seven reads cut silently at 1,000 rows now page with pageAll (BUILT, local; push on "release")

- **Step 0 (read-only, counts only, CI idle, 27 Dec 17:34–17:42Z):** coverage published UNIT mappings 409 (table 732);
  already past 1,000 and cut: blueprint `question_versions` (1,315 / 1,121), publish-impact published questions (1,071
  in one version — feeds the typed confirmation), admin review stats (1,071 events by one admin in 60 days); at the edge:
  practice pool 1,003, landing servable count (≥ 1,003; its 5,000-row bound never fired because the Data API cut at 1,000).
- **Fix (code only, no migration, no DB write):** `lib/supabase/page-all.ts` (no new helper), stable order + `.range`:
  publish-impact (its question, lesson and progress counts; failed / cut short → null, publish stays off); the WHOLE
  coverage block (8 reads; cut short → UNAVAILABLE "`<table>`: cut short"); blueprint versions (`readAllRows`, throws);
  `getMyReviewStats` (→ null); exam-topic questions (cut short = a failed read); practice pool (same filters, same
  engine; failed / cut short → no pool + server log); landing count (`pageAll(build, QUESTION_LIMIT)`: rows needed —
  PRO-reserved ids from an RPC and QA-fixture topics are dropped in the app; at the bound → no number).
- **Gates (owner-approved #175):** ROW-LIMIT-FIX R-3: `.limit(N)` with N > 1,000 (a number or a same-file const) is
  unbounded, variable limits not flagged, N-7 / N-8; `_pg-supabase.cjs` `.order()` + `.range()`; F2-PRACTICE and
  PUBLIC-STATS fakes serve `.range` slices (PUBLIC-STATS also allows `@/lib/supabase/page-all`). READERS' fake needed no
  change. New offline gate COVERAGE-PAGING (CP-1..CP-7): 999 / 1,000 / 2,500 rows per read through a PostgREST-faithful
  fake (slice + 1,000 cap), negative controls (old read put back, range-ignoring fake), practice same-filters / same-picks.

## PAGING-WATCH (owner, 2026-12-28 — from COVERAGE-MAPPINGS-PAGING): unpaged reads under 500 rows today (OPEN; watch, no change now)

Each read below returns at most 1,000 rows (Data API Max rows) and says nothing when it cuts; all are far below that on
27 Dec 2026 (counts read-only). Page one with `pageAll` when its table nears 500 rows.
- **Whole master-tree reads, `canonical_taxonomy_nodes` (367 rows):** `lib/syllabus/publish-impact.ts:55` (tree),
  `services/taxonomy/taxonomy.service.ts:180 / 189 / 275`, `services/syllabus/intake.service.ts:103 / 196`,
  `services/syllabus/map-intake.service.ts:116`, `services/admin.service.ts:581 / 1494 / 1495`,
  `services/learning/coverage.service.ts:65`, `services/lessons/lesson-authoring.service.ts:60`,
  `lib/syllabus/import-catalog.ts:11`, `services/admin-content-studio.service.ts:387` (`.limit(2000)`, still cut at 1,000).
- **Other small whole-table reads:** `exam_doc_versions` (318) `services/exam-knowledge/admin-exam-knowledge.service.ts:380`;
  `subtopics` (273) `services/admin-content-studio.service.ts:201`, `services/question-factory/question-taxonomy-resolver.ts:338`;
  `exam_knowledge_documents` (302) per-exam reads; `canonical_taxonomy_nodes` fixture topics
  `lib/landing/public-stats.server.ts` `fixtureTopicIds` (`.limit(QUESTION_LIMIT)`, a few rows).
- **Mapping reads in chunks of 200 ids:** `services/learning/exam-membership.service.ts:68`, `services/learning/exam-topic.service.ts`
  (syllabus mappings; 732 in the table, at most 262 per version).
- **Per-user / per-batch reads with a `.limit` over 1,000 (still cut at 1,000):** `lib/practice/server.ts` `lastAnswered`
  (`practice_answers`, 4 rows; also a URL of up to ~1,000 question ids), `lib/memory-lock/server.ts:25` (`user_mistake_vault`,
  max 3 per user), `services/mistake-longitudinal-intelligence.service.ts:670` (`attempt_answers`, 0), `services/assessment.service.ts`
  `leaderboardOptIns` (`user_profiles`, 41), `services/question-factory/admin-question-factory.service.ts:644`
  (review view marks: ≤ 50 ids, 43 marks per admin in 12 h), `services/questions/subtopic-map.service.ts:399 / 400`,
  `services/question-factory/question-taxonomy-resolver.ts:310`.
- **Exam-topic PYQ sources:** `services/learning/exam-topic.service.ts` `question_sources … .in("question_id", qIds)`
  (bounded by one topic's questions; largest topic 171).
- **Unchanged on purpose:** `services/adaptive/adaptive-analytics.service.ts:424 / 1040` (ROW-LIMIT-FIX REVIEWED: 42703,
  always 0 rows); `services/adaptive/adaptive-remediation.service.ts` `.limit(remainingLimit)` (≤ 50).
- **Follow-up sweep (owner):** the same sweep of `app/` and `components/` (this lane covered `services/` and `lib/` only;
  R-3 already scans them for `questions` / intake / map items).

## READERS-PAGING (owner, 2026-12-27 — CI-HYGIENE-1 dispatch 52113503919): READERS R-06 failed once questions passed 1,000 rows (BUILT, pre-approved fix; proof = READERS 10/10 live)

- **What:** the shared dispatch 52113503919 (main 1aefa073, `admin_mfa=true`) was red on one line: live-gates (db, 45)
  `READERS FAIL exit 1 — passed 8/9 · failing [R-06]`. READERS had passed 9/9 in the 10 live runs before (25 Dec 07:43Z …
  nightly 52030159159, 27 Dec 00:29Z).
- **Cause (owner accepted: test-mock fault exposed by data growth; production unaffected):** R-06 runs
  `CurriculumCoverageService.getCurriculumCoverageMatrix` through the gate's `mockClient` over whole-table snapshots. The
  service reads questions with `pageAll` (pages of 1,000; a short page ends the read). The mock ignored `.range()` and
  returned every row on every page, so with ≥ 1,000 questions all 20 pages were "full" → `truncated` → "questions: cut
  short" → UNAVAILABLE. Questions went 870 → 1,315 (445 added 27 Dec 00:33–00:51Z). Not a code regression (the pushes
  f901a337..1aefa073 do not touch the coverage path) and not a race (the db shard runs one gate at a time).
- **Fix:** `mockClient` serves only the `.range(from, to)` slice. New R-10 (static, also `--offline`): the coverage read
  through the mock with 1,000 and 2,500 questions is AVAILABLE and counts every question; negative control: a
  range-ignoring mock fails it. No other READERS assertion changed. Pin READERS 9 → 10; READERS-OFFLINE 3 → 4 lines.

## MOCK-PAGING-SWEEP (owner, 2026-12-27 — from READERS-PAGING): other gates whose fake Supabase client ignores paging (OPEN; owner decides)

Read-only sweep, 27 Dec 2026: about 60 scripts build a fake supabase-js client (`new Proxy` / chain builders).
- **Fed with live rows (can grow past 1,000):** only READERS (fixed in READERS-PAGING).
- **pg-backed stand-in** `scripts/live/_pg-supabase.cjs` (PUBLISH-IMPACT-LIVE): answers from the gate's own pg connection,
  has no `.range()` / `.order()` (a paging reader would throw, never read short) and no 1,000-row cap. So it cannot hide a
  cut-short read, but it also would not show a production ROW-LIMIT bug. Low risk.
- **Synthetic fixtures (small inline rows; data growth cannot reach them):** every other mock, including those with a
  no-op `range` (e.g. HOTFIX2-COVERAGE, GAP2-1B, GAP2-2B, QB-KEY1, OPS-LEAN-1 admin reads, ADMIN-UX-5) and those with no
  `range` at all (GAP2-2A, DRILL1, UX2A L-5). They only break if a fixture itself grows past 1,000 rows.
- Live counts (27 Dec, read-only): questions 1,315 · question_versions 1,315 · question_options 5,260 · question_answers
  1,315 · syllabus_intake_items 1,164 · exam_syllabus_canonical_mappings 732 · canonical_taxonomy_nodes 367 ·
  exam_syllabus_nodes 358 · topics 89 · taxonomy_node_aliases 54 · exam_syllabus_versions 34 · document_versions 22 ·
  learning_documents 20 · exams 20 · subjects 5 · learning_units 1 · course_lessons 1 · syllabus_map_items 0 · exam_posts 0
  · mock_questions 0.
- **Do (if the owner wants it):** one shared PostgREST-faithful mock helper (range slice + 1,000-row cap) and an offline
  check that no gate defines its own range-ignoring builder over live rows.

## PAGEALL-CAP (owner, 2026-12-27 — from READERS-PAGING): pageAll stops at 20 pages (20,000 rows); a whole-table read past that is reported UNAVAILABLE (OPEN; no code change now)

`lib/supabase/page-all.ts` reads at most `max` = 20,000 rows and then sets `truncated`. The coverage service turns that
into an UNAVAILABLE matrix, and `readAllRows` throws a RowLimitError (admin question bank, blueprint, importer allow-list).
Headroom on 27 Dec 2026 (whole-table counts; most other paged reads are filtered by session / version / subtree):
- questions 1,315 / 20,000 (18,685 left, 6.6 % used): coverage, curriculum blueprint, admin question bank, version counts,
  importer allow-list
- question_versions 1,315 (admin bank: only versions of questions without a current version)
- syllabus_intake_items 1,164 (read per session) · canonical_taxonomy_nodes 367 (subtree reads) · exam_syllabus_nodes 358 ·
  taxonomy_node_aliases 54 · exams 20 · syllabus_map_items 0
- **Related, not paged (Data API Max rows = 1,000, cut silently):** the coverage read of published UNIT mappings
  (`exam_syllabus_canonical_mappings`, 409 rows returned today of 732 in the table; 591 left), and its whole-table reads of
  topics 89, learning_documents 20, document_versions 22, learning_units 1, subjects 5. The mappings read is the nearest to
  a limit; page it (or count it) before about 1,000 published mappings.

## QS-MFASESSIONGONE-400 (owner, 2026-12-27 — from the red nightly 52030159159): QA-SESSION-PROBE failed in the dbfree shard (cause found; fix RELEASED 27 Dec in its own push; CLOSES on the next nightly with QA-SESSION-PROBE PASS in all six jobs)

- **What:** nightly 52030159159 (27 Dec 2026 00:15Z, head f901a337), shard `live-gates (dbfree, 20)`.
  `QA-SESSION-PROBE FAIL exit 1 — passed 3/4 · failing [QS-MFASESSIONGONE-400, Q-03]`. Three rounds (verify, list
  factors, verify) each returned 400 `AuthSessionMissingError`.
- The same gate **passed 4/4** in the security shard of the same run. The two shards overlapped (dbfree 00:18–00:32Z,
  security 00:18–00:38Z).
- The first QS-MFASESSIONGONE since MFA-LIST-400-FIX (d748d782, dispatch 51709974632).
- **Owner rule:** a security gate always blocks. The next push waits until this lane explains it, or until the next nightly
  is green on both shards.
- **Lane:** its own session and worktree (`fix/qs-mfasessiongone-400`), report `docs/ops/QS_MFASESSIONGONE_400.md`. No
  re-run of the gate, no live action without the owner's OK.
- **Cause (lane report):** five CI jobs (live-gates db / dbfree / security / pages + live-journeys) start together and
  each signs in the same qa-admin / qa-staff fresh with TOTP; an accepted code deletes the account's other AAL1
  sessions. A job can be hit up to 4 times per account; the probe allowed 3 rounds and dbfree lost all 3. Since
  MFA-LIST-400-FIX the parallel probes needed a retry 11 times in 55 (failed once); dbtail, which runs alone, 0 in 11.
- **Fix (owner OK by name 27 Dec):** 6 rounds + `who=admin|staff` on the diag; AUTH-HARDEN-1 H-11c re-pinned, H-11d new
  (rounds ≥ parallel probe jobs in ci-gates.yml + 1); QA-SESSION-PROBE cap 120 → 180 s. CI-only push, no dispatch.
- **Proof:** the next nightly — QA-SESSION-PROBE PASS in all six jobs (`warns 1` is fine). A FAIL = stop and ask, no
  re-run. Structural fix: QA-ACCOUNT-PER-SHARD below.

## QA-ACCOUNT-PER-SHARD (owner, 2026-12-27 — from QS-MFASESSIONGONE-400): one QA admin/staff pair per parallel shard, the structural fix (OPEN; the owner sets up the accounts and secrets first)

QS-MFASESSIONGONE-400 (`docs/ops/QS_MFASESSIONGONE_400.md`, nightly 52030159159): five CI jobs (live-gates db / dbfree /
security / pages + live-journeys) start together and each makes a fresh TOTP sign-in of the SAME qa-admin and qa-staff.
An accepted TOTP code deletes the account's other half-finished (AAL1) sessions, so the jobs wipe each other's sign-ins.
The QS-MFASESSIONGONE-400 lane makes this survivable (6 rounds, AUTH-HARDEN-1 H-11d ties the rounds to the number of
parallel probe jobs, probe cap 180 s). This item removes the race itself: each parallel job signs in its OWN admin/staff
pair, so no job's verify can delete another job's session.

- **Owner first:** create one QA admin + one QA staff account per parallel job (5 jobs → 5 pairs, or 4 extra pairs on top
  of the current one), on the reserved `.test` domain, with the same roles as today's pair, each enrolled in TOTP. Add
  each TOTP secret as a GitHub secret in the `ci-live` environment and in `.env.local`. Claude never creates the accounts
  or sees the secrets.
- **Then the lane:** extend the `qa-session.cjs` allow-list and TOTP secret map; give each job its pair by a job-level env
  (for example `QA_SHARD_SLOT`), so gates keep asking for "qa-admin" and the helper picks the job's pair; H-12 (secrets
  only from GitHub secrets, only in the live jobs) and log-scan's secret list cover the new secrets; every gate that
  looks up the QA admin/staff by e-mail or id (fixture owners, RBAC role checks, QA-exclusion lists) learns the extra
  accounts; an offline gate fails if two parallel jobs share a pair. Negative controls for each.
- **Watch item, same mechanism (not a failure yet):** SEC1D-LIVE L-06 (security shard) uses a deliberately AAL1 qa-admin
  session, and MFA-SIGNOUT-LIVE (dbfree shard) makes fresh qa-admin TOTP verifies. If the two ever run at the same time,
  the verify deletes the L-06 session. In nightly 52030159159 they were about 4.5 minutes apart (MFA-SIGNOUT-LIVE
  00:28:57Z, SEC1D-LIVE 00:33:26Z). Per-shard accounts remove this too, because the two shards would use different
  accounts.
- **Proof:** a full live dispatch (admin_mfa=true) and the next nightly with QA-SESSION-PROBE `warns 0` in all six
  places. Security lane: the owner's OK by name for the gate changes, then "release", then one live dispatch.

## OFFLINE-JOB-HEADROOM (owner, 2026-12-27 — found in CI-HYGIENE-1; separate from that lane): the CI offline job runs out of time (owner chose A 27 Dec: limit 15 → 20, BUILT locally in its own commit on ci/ci-hygiene-1, pushed with that lane; B not done)

What happened: nightly 52030159159 (27 Dec, f901a337) cancelled the `offline` job at its 15-minute limit
(`timeout-minutes: 15`, ci-gates.yml). Recent offline job times: push 52021244267 10.2 min, push 52000313980 10.6 min, push
51872477837 11.3 min, dispatch 51875687563 14.0 min, nightly 52030159159 15.1 min (cancelled). The list has 272 gates;
CI-HYGIENE-1 adds 4 (GATE-LOG-ALWAYS about 12 s, the other three under 1 s each), so about +15 s. A cancelled offline job
fails the run, and the deploy's CI gate waits on `offline` of exactly that commit, so this can block a deploy as well.
Options (owner decides):
- **A — raise the limit to 20 min.** One line, no gate removed, no change to the deploy gate (it waits on the job name).
  Cost: none unless the job really runs longer. Re-check the times after a week of runs.
- **B — split `offline` into two parallel jobs** (for example the two slowest groups — TSC / LINT / build-type gates vs.
  the script gates). Shorter wall time, but about 1–2 extra billed minutes per run for the second setup (checkout, npm
  ci), and pre-promotion.cjs, DEPLOY-GATE-1 and RELEASE_RUNBOOK name the `offline` check, so all of them change too.
- Recommendation: A now (it is the smaller change and fixes the cancellations); B only if the job keeps passing 15 min.
Gate: whatever the choice, CI-SPEED-1-B / DEPLOY-GATE-1 must still pin the job names the deploy waits for.

## CI-HYGIENE-1 (owner, 2026-12-27): six CI / script items in one lane (BUILT, local on ci/ci-hygiene-1; owner OK 27 Dec on all 6 security-gate changes by name; push frozen — after the lesson-embed lane, then ONE dispatch)

Owner 27 Dec (#175): approved by name — RLS at REPEATABLE READ, SECDEF-S2-1 own-room counts + 3 controls, the SECDEF-RATCHET "replaces" rule, the same rule in EXAM-LOGO-1-LIVE A-1 / PUBLISH-CONFIRM-LIVE, the ONBOARD-FIX-1-B-LIVE split, gate-classes.json (neither list = security). SECDEF-S2-1: the first local run was 6/7 (its own new control: COINS-FREEZE 112 makes fn_award_gamification_reward write nothing; the control now inserts directly); the one approved rerun passed 7/7. Push order once the freeze lifts: the lesson-embed lane first (with the P1 gate count fix), then these commits, then ONE dispatch (live=true, admin_mfa=true) for both. QA-SESSION-PROBE QS-MFASESSIONGONE-400 (nightly 52030159159) blocks until its own lane explains it or the owner overrides it by name.

CI + scripts only: no app code, no DB write, no migration. Every item has an offline gate with negative controls.
1. **WHOLE-COUNT-RACES (HIGH items).**
   - RLS: each table's P-2 / P-3 counts come from ONE snapshot (the block begins REPEATABLE READ); P-2 asserts the
     snapshot guard. Counting only own rows would gut P-2 / P-3, which must see every row.
   - SECDEF-S2-1: counts only the fixture room's own coin / gamification / activity rows. S-2 gains 3 savepoint controls;
     the FAIL line prints before → after.
   - LESSON-PERF-B3-LIVE: its counts were already own rows. Its delete retries now wait 3 s / 6 s, and L-4 prints
     start → before cleanup → end.
   - Proof: WHOLE-COUNT-RACES (offline, static + 5 old-form controls). `--local-pg` runs an empty throwaway PG 17 with a
     real second connection: READ COMMITTED trips, REPEATABLE READ and own rows hold.
2. **GATE-LOG-ALWAYS + OFFLINE-LOG-DETAIL.**
   - `scripts/live/run-live-local.cjs` plus `scripts/live/gate-classes.json` (48 + 1 security, 62 other; unlisted =
     security).
   - The offline runner keeps every failing gate's full output and shows the 2 lines after each FAIL.
   - Gate GATE-LOG-ALWAYS 21/21.
3. **SMOKE-WARN-TEXT.** `run-quiet` echoes each WARN line's text for CF-DEPLOY-SMOKE / POST-PROMOTION-SMOKE (else
   `--show-warns`). It is log-scanned; e-mails, URLs, long numbers and secrets are dropped. The deploy workflow is
   unchanged. Today's 3 warnings: no mock link on /mock-tests; no current-affairs article; no current-affairs date page.
4. **ROLLBACK-CHAIN-PROBE-SAFE.** The probe is read-only by default; `--write=<n>` writes one named file and never
   downgrades a PROVEN line; any connection error fails closed. Gate 8/8.
5. **SECDEF-PENDING-REPLACE.** `"replaces"` nets 0 while the old signature is live; SR-1 refuses both / neither live or
   an unknown signature. EXAM-LOGO-1-LIVE A-1 and PUBLISH-CONFIRM-LIVE use the same rule. Gate 19/19.
6. **ONBOARD-FIX-1-B-LIVE in CI** (security shard, right before PAY1-REVOKE-LIVE): B-1..B-8, 21 checks; B-9 rollback DDL only
   with `--pre` / `--local`.

## PAYMENTS-GO-LIVE (owner, 2026-12-27): checklist for the payments go-live step (OPEN; collects items, run at PAY-1 B8)

The owner runs these at the payments cutover, in DEPLOY-BEFORE-ACTIVATE order (code on main → production deploy verified
→ then activate). The B8 row of `docs/payments/PAY_1_DESIGN.md` §3 (phased plan) holds the main steps (live keys, webhook,
`RAZORPAY_LIVE_APPROVED`, `PRO_ENABLED` / `PAYMENTS_ENABLED`, the DB paywall switch).
- [ ] **MOCK-RULES 2a, in ONE step (owner, 27 Dec):**
  - flip `free_limits_enabled` (FREE_LIMITS_ENABLED; owner-only switch on /admin/access);
  - **and** set `FEATURE MISTAKE_DRILLS` to **FREE** on the same access page.

  Only after MOCK-RULES 2a is on production. With drills left PRO, Free students lose drills entirely; with the switch
  left OFF, every Free limit stays open. Report: `docs/ops/MOCK_RULES_2_STEP0.md` §9 / §10.8.
- [ ] The cron pings move to Cloudflare Cron Triggers in the same lane (CRON-TO-CF, below).
- [ ] **RESILIENCE-AUDIT R8–R14 (owner, 31 Dec — payments go-live blockers, built in the go-live lane with CRON-TO-CF;
  details in `docs/ops/RESILIENCE_AUDIT_MATRIX.md`):**
  - R8 a brief DB read error during the webhook marks a PAID event IGNORED for good;
  - R9 reload after "payment received, confirming" offers Pay again → a real double charge;
  - R10 old FAILED orders starve the reconcile safety net;
  - R11 the verify screen says "Pro will appear" for terminal refusals, and the verify call has no timeout;
  - R12 Razorpay API calls have no timeout;
  - R13 "Couldn't reach the payment provider" → Retry is blocked for 30 min;
  - R14 the webhook answers 400 / 409 for refusals that will never succeed.

## IMPORTER-PASSAGE-COPY (owner, 2026-12-27 — PASSAGE-GROUPS P1 is live, efa44f5f): the importer says how to use passage sets (BUILT, local; waits for the owner's screenshot OK and "release")

UI and prompt text only: checks, import (DRAFT, admin-only commit) and server unchanged. UI-only release: offline list +
server checks, push, deploy, prod-smoke — no live dispatch (SPEED-RULES-1).
- The too-long passage hint (step 3, "Why" line + open row) is the owner's: "This question carries a long passage. Put
  the passage in passage_text (first row of the set) and give each question of the passage the same passage_key." Many
  rows: "These questions carry long passages. Put each passage in passage_text (first row of its set) and give each
  question of a passage the same passage_key." The open row has "See an example": three rows (a set of two, a question
  without a passage) that the real set rules accept (`lib/admin/passage-example.ts`).
- The AI prompt asks for 17 columns (+ passage_key, passage_text) and a PASSAGE SETS part: the passage once on the first
  row of a set, the rows of a set together, 2–10 questions. Its four pieces join the approved revert list
  (`scripts/image-slots-prompt.cjs`), so ADMIN-UX-11 U-07 / CF-IMAGES-HEALTH U-14 / BULK-IMPORTER-2 B-02 keep their old
  hash — the owner approves that list change BY NAME before the push.
- STEP3-ALIGN-PAGES-P9-DRIFT fixed (P-9 pins the "Language: …" part).
- Bug HIGH (owner, 27 Dec — CGL26-AISKILLS row 17, options differing only in , ; : — whole set skipped): Gate 1 compared
  one question's options through normalizeForComparison (punctuation → spaces). Now normalizeOptionForEquality: equal
  only when identical after trimming, collapsing whitespace and case-folding. Step 0: no client copy of the check; no
  database function compares one question's options (only UNIQUE (question_version_id, option_key)). Server file
  changed → ADMIN-UX-11 U-07 + CF-IMAGES-HEALTH U-14 byte-pins re-pinned in a PROPOSED commit — owner OK BY NAME.
  The owner's AISKILLS CSV is needed for the re-check (not on this laptop).
Gate IMPORTER-PASSAGE-COPY (C-01..C-05, 17 controls); re-pins: IMAGE-SLOTS S-07, IMPORTER-MESSAGES M-06,
PASSAGE-GROUPS-P1 PG-09. Shots + the full prompt: `docs/design/screens/importer-passage-copy` (fixture bulk13 / bulk1).

## SECDEF-PENDING-REPLACE (owner, 2026-12-26 — from ONBOARD-FIX-1 Part B go DB; security tooling, small): the ratchet must model a pending entry that REPLACES a function (BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release")

What happened: before applying 188, SECDEF-RATCHET SR-5 went red (7/8) on production: "total 159 > max 158, client 76 > 75,
A 76 > 75". The live database was exactly right (159 / 76 / A 76 = the allow-list max). 188 drops
fn_request_account_deletion(boolean) and creates (boolean, jsonb) in one migration (no net change), but the allow-list
listed the new signature as pending_migration, and the ratchet subtracts EVERY not-live pending entry from max (it
assumes a pending entry is an ADDED function). The owner approved applying anyway with stop conditions; right after
188 the ratchet was 8/8 at 159 / 76 / 76 (no rollback needed).
Do:
- a pending entry may say what it replaces, e.g. `"replaces": "fn_request_account_deletion(p_understood boolean)"`;
  SR-5 then subtracts nothing for it while the replaced signature is still live (net zero), and SR-1 requires the
  replaced signature to be live before the apply and gone after it (a replace that leaves both = FAIL);
- SR-5p negative controls: a replace counted as an add → caught; "replaces" naming a signature that is not in the
  allow-list → FAIL; both old and new live after the apply → FAIL;
- MIGRATION_RUNBOOK: drop + create in one migration = "replaces", never a bare pending entry (precedents 177, 182, 188).
Never again: a pre-apply ratchet run must be green for a replace without the owner overriding a security gate.

## MIDDLEWARE-COMMENT-15 (owner, 2026-12-26 — from ONBOARD-FIX-1 Part B; small, later lane): the "7 days" comment in lib/supabase/middleware.ts (OPEN)

lib/supabase/middleware.ts still says "signs in within the 7 days opens /account/restore first". Since migration 188 the
window is 15 days (the code reads erase_after from the database, so behaviour is right; only the comment is stale). Part B
left the file byte-identical because SIGNIN-REDESIGN-1 S-5 pins its fingerprint (an auth file). Fix in a later lane:
change the comment AND re-pin S-5 in the same commit, with the owner's approval by name (auth-file pin).

## WHATSAPP-OPT-IN (owner, 2026-12-26 — from ONBOARD-FIX-1 Part B): WhatsApp reminders need their own opt-in when they launch (OPEN, before any WhatsApp message)

What the owner decided: the phone purpose text (Settings EN + HI, Privacy Policy) says the number is used for reminders
(e-mail or WhatsApp) "only if you turn them on". Saving a phone number is NOT consent to WhatsApp messages. Before the
first WhatsApp reminder is sent:
- a separate, unticked WhatsApp switch in Settings › Notifications (off by default, one per student, logged with the
  date it was turned on), and a way to turn it off in one tap and from the message itself (STOP);
- the reminder sender reads the switch; a number with the switch off gets nothing;
- Privacy Policy row for WhatsApp (provider, what is sent, retention), owner + lawyer review (#123) first;
- e-mail reminders follow the same rule (their own switch), as the text promises.
Where: Settings › Notifications (now "soon"), the future reminder job. Nothing in ONBOARD-FIX-1 sends any message.

## IMPORTER-MESSAGES (owner, 2026-12-26 — screenshot of Check & import, 45 rows): step 3 of the bulk importer in plain words (BUILT, local; waits for the owner's screenshot OK and "release")

Wording only: the checks, counts and import (DRAFT, admin-only commit) are unchanged; no server change. UI-only release:
offline list + server checks, push, deploy, prod-smoke — no live dispatch (SPEED-RULES-1). Done in
`lib/admin/check-groups.ts` and the studio: every reason the server or the CSV step sends has a short plain tag ("Too
long"; "Not accepted" is the last fallback, was "Other problem"); the "Why" line says a cause once ("Rows 18 and 20:
question text is longer than 2,000 characters."); no server field names or gate numbers in step 3 (`plainWords`); the
look-alike line names its rows with "Show them" and says they are not duplicates; the import bar counts each skipped row
once, under its Status tag ("43 will import · 2 skipped (too long) See them"), so its duplicates agree with the
Duplicates filter; a too-long question with a passage says "Long passages will be supported with passage groups — keep
this row aside for now." Gate IMPORTER-MESSAGES (M-01..M-06); fixture screens `bulk13` / `bulk14`. Follow-up, not in
this lane: PASSAGE-GROUPS (long cloze / comprehension passages) — the hint promises it.
Owner 26 Dec: screenshots approved; the three extra wording changes accepted ("Explanation too short", "set by % answered
right", no "(Gate n)" in the open row).
Queue (owner 26 Dec): Part B (ONBOARD-FIX-1 187/188) pushes first, then AUTH-UI-SPLIT, then this lane. Push only after
both their dispatches are green and no lane is mid-push; UI-only, so deploy + prod-smoke and no dispatch.

## OPTION-SET-PUNCTUATION (owner, 2026-12-27 — found in IMPORTER-PASSAGE-COPY Step 0): the cross-question option-set rule also drops punctuation (OPEN; migration = owner OK)

The 175 duplicate rule (fn_import_question_drafts, fn_update_question_draft, 190's set import; mirrored in
lib/questions/duplicate-rule.ts) compares option SETS through fn_question_stem_checksum, which turns , : ; ? ! ( ) …
into spaces. Options that are only punctuation ("," ";" ":" "—") all checksum alike, so two DIFFERENT punctuation
questions with the same wording (same stem checksum) count as the same option set: an exact duplicate (refused) or a
conflicting answer. Not the AISKILLS bug (that was Gate 1, one question), and no case seen yet. Fix needs a migration
(an option checksum that keeps punctuation) + the client mirror — owner OK before any DB change.

## STEP3-ALIGN-PAGES-P9-DRIFT (owner, 2026-12-26 — found in IMPORTER-MESSAGES): re-pin P-9 of the local browser gate (FIXED in IMPORTER-PASSAGE-COPY, local)

`scripts/live/test_step3_align_pages.cjs` P-9 expects the open row's facts to start with "PYQ · SSC CGL 2026 …", but a
later lane put "Language: English · " first (`rowFacts` in the studio). Local fixture gate only (not in CI); 64/65 on the
IMPORTER-MESSAGES fixture build, P-9 the one failure. Fix: pin the line with its "Language: …" part; nothing else changes.

## CRON-TO-CF (owner, 2026-12-25 — from REPO-PRIVATE-CHECK / CI-COST-1 fix 2): the three cron pings move to Cloudflare Cron Triggers (OPEN; REQUIRED before payments go-live — do it IN the payments go-live lane)

**REQUIRED before payments go-live (owner, 2026-12-30, from SCHEDULE-WATCH):** payments must not go live on GitHub
schedules. Measured over 14 days (`docs/ops/SCHEDULE_WATCH.md`): GitHub ran the 15-min reconcile ~4 times a day (of 96
slots) and the hourly emails ~4 times a day (of 24), with typical gaps of 5.5–6 h and up to ~11 h. SCHEDULE-WATCH would
alert on those gaps but cannot make the runs happen; the go-live lane is not ready to ship until these crons run on
Cloudflare.

`payments-reconcile.yml` (every 15 min), `payments-emails.yml` (hourly) and `account-erase.yml` (daily) only POST a
couragelibrary.in cron route with `CRON_SECRET`. Today their jobs skip (switches `PAYMENTS_RECONCILE_ENABLED` /
`PAYMENTS_EMAILS_ENABLED` / `ACCOUNT_ERASE_ENABLED` off), so they cost 0 minutes. Switched on, they would bill ~3,630
minutes a month (each job rounds up to one minute; 2,880 + 720 + 30) if the repository were private — and on the public
repository GitHub ran only 86 of the ~2,880 scheduled reconcile runs in 30 days (schedules are dropped under load).
Build: a `scheduled` handler in the worker (Workers Paid includes Cron Triggers) that calls the same route logic with the
same lease / idempotency, the triggers in `wrangler.jsonc`, then retire the three workflows. Touches payments-reconcile
and account-erase, so it ships with the payments go-live lane, not alone. Gate: the cron schedule pinned, the route's
lease proven under overlap, no secret in `wrangler.jsonc`.

## OFFLINE-LOG-DETAIL (owner, 2026-12-26 — fold INTO GATE-LOG-ALWAYS, 9638bea2 on feat/email-otp): the offline runner keeps the full output of every failing gate (BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release")

`scripts/ci/run-offline-local.cjs:51` keeps only the first 3 lines matching `FAIL|Error` (case-sensitive, 200 chars each).
SEC1C prints its reason on the line AFTER the FAIL line (`<page>: ERROR …` / `calls before denial: …`), so the kept log
of the 26 Dec SEC1C failure could not show whether it was a resource error or an access bug, and it took a diagnostic rerun
(passed 26/26 in 14 s; the 43 s failure came while Windows reported "insufficient system resources"). **Do:** for every
failing gate, keep its whole output (at least every line after each FAIL) in a kept log file next to the summary, so a
security-gate failure can always be explained without a rerun.

## NIGHTLY-MFA-TRUE (owner, 2026-12-26 — from CI-COST-1): the nightly tests production's MFA mode (BUILT, ships IN the AUTH-UI-SPLIT push 26 Dec 2026; CLOSES on the first green nightly with "(admin_mfa=true)" in its live-queue step name)

Production runs `ADMIN_MFA_REQUIRED=true` (wrangler.jsonc), but a scheduled ci-gates run has no inputs, so the live
jobs' expression `github.event_name == 'workflow_dispatch' && inputs.admin_mfa && 'true' || 'false'` gives `false`: the
nightly tests the MFA-off path. **Do:** scheduled runs compute `admin_mfa=true` (dispatches keep their input). Change the
one expression everywhere it appears (the live jobs' `ADMIN_MFA_REQUIRED`, `live-build`, the live-queue step-name marker,
`NIGHTLY_ADMIN_MFA`); CI-COST-1 F3 / F4-3 already require them to be the same expression, so the nightly skip rule
follows by itself (it then counts only `admin_mfa=true` dispatches). Update pins: CI-COST-1, AUTH-HARDEN-1 H-13,
LIVE-QUEUE-1 if it reads the expression. **Proof:** the first nightly after it must be green with `(admin_mfa=true)` in
its live-queue step name — else stop and report.

## CI-COST-1 (owner, 2026-12-25 — fixes 1, 3, 4 of REPO-PRIVATE-CHECK): fewer billed Actions minutes, no gate removed — CLOSED 26 Dec (main+prod 34f969b5, dispatch 51875687563 green)

Fix 1: `cloudflare-deploy` starts on the successful ci-gates push run (workflow_run) instead of polling ~16 min; the CI
gate step is byte-for-byte unchanged; job `order` keeps push order. Fix 3: one production build per live run (job
`live-build`, Actions cache, exact key; a miss builds as before). Fix 4: the nightly also skips after a full live
dispatch of the same SHA within 24 h, with a 72 h floor. Gate CI-COST-1 (`scripts/ci/test_ci_cost1.cjs`, 43 negative
controls). Details: `docs/ops/CI_COST_1.md`.
- **Proof (25 Dec):** push run 51848233459 green; deploy 51850217447 started from its completion (event `workflow_run`,
  `order`: "production 2c15077 vs payload bcae369: behind — deploy"), CI-CHECKS 4 s, 8 billed min (before 25–28);
  production serves bcae369. Dispatch 51851147090 (`live=true, admin_mfa=true`): step name rendered `(admin_mfa=true)`;
  `live-build` built once (120 s), every live job restored it (1–3 s) and skipped its build; 148 billed min (before
  152–156), 56 min wall (before 58–59). **Red only on live-gates (security) ADMIN-DATA-1-LIVE Z-1** (36 passed, 1 FAIL) =
  ADMIN-DATA-Z1-RACE; read-only check afterwards: 0 fixture categories, 0 cycles of 2100, 0 gate audit rows.
- **Closed 26 Dec:** main+prod 34f969b5 (with the Z-1 fix). Push run 51872477837 green, deploy 51874421067 started from it
  (workflow_run), 12 billed min. Nightly 51872813145 green (`(admin_mfa=false)`, 148 billed min, 59 min wall), the first
  green nightly since 22 Dec. Dispatch 51875687563 (`live=true, admin_mfa=true`) green: `(admin_mfa=true)`, 1 build + 6
  restores, GATE-COUNTS 123/123, ADMIN-DATA-1-LIVE 43/43 in both runs. 182 billed min, of which live-queue billed 35 min
  waiting for the nightly.
- **Notes for a later cost lane:** (1) the live-queue job bills its wait while another live run holds the queue (35 min
  here). (2) The deploy's CI gate takes the NEWEST check run per name on the commit, so a nightly started on the same commit
  makes the deploy wait for the nightly's scope / offline / server-checks (149 s here), and a red one would fail the deploy.
  This existed before CI-COST-1 too.

## POSTFLIGHT-NULL-PASS (found 2026-12-26 in SIGNED-IN-DEVICES; small, before the next SECURITY DEFINER migration): a missing search_path passes the 186 postflight (OPEN)

Migration 186's postflight checks `NOT (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] …)`. A function
without `proconfig` gives NULL there, `NOT NULL` is NULL, and the `IF` does not raise: a copy of the function with no
`SET search_path` would pass. Found while proving 189's postflight on the local copy (variant v4, no search_path, applied
until fixed). 189 uses `IF NOT COALESCE((SELECT p.prosecdef AND p.proconfig IS NOT DISTINCT FROM ARRAY[...] …), false)`.
186 is applied and is never edited; production's fn_otp_attempt does have its search_path (SECDEF-RATCHET checks it on
every live run). Fix: a template line in `docs/database/MIGRATION_RUNBOOK.md` and an offline check that refuses a new
migration's postflight written the NULL-passing way; grep the earlier migrations for the same form and record which
ones have it.

## GATE-LOG-ALWAYS (owner, 2026-12-26 — from OTP-ATTEMPT-LIMIT): every live gate run writes its own log file before any retry (BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release")

What happened: in the 186 release, the production round before the apply ran SEC-HOTFIX-4 RLS. It exited 1 with no FAIL line
and no summary line. Its output went to a shared scratch file that the next gate overwrote, so the cause cannot be shown. The
retry was 13/13 and every gate after the apply was green. The owner accepted the outcome this time.

**Rule (#175, owner):** a SECURITY gate (RLS, SECDEF, RBAC, auth, payments, 167-hardening and similar) that exits non-zero
means stop and ask the owner, **even with 0 FAIL lines**. The 0-FAIL retry rule does not apply to it.

**Build:**
- one wrapper for running live gates locally: `scripts/live/run-live-local.cjs` or an extension of `run-quiet.cjs`;
- it writes `<dir>/<n>-<GATE-ID>-<attempt>.log` (masked through SAFE-NET) before printing anything, keeps every attempt,
  and prints the log path with the exit code;
- a security gate's non-zero exit prints "STOP: security gate — ask the owner" and refuses a retry in the same run;
- the runbook step "production --pre / post-apply round" uses the wrapper;
- an offline check with negative controls: a run without a log, an overwritten log, and a security-gate retry are all caught.

## CI-SHALLOW-SAFE (owner, 2026-12-25 — from ONBOARD-FIX-1 Part A; priority HIGH, small): no offline gate may depend on history CI does not have (OPEN)

What happened: push run 51735297671 (main 42cd223e) went red on ONBOARD-FIX-1 OF-12. It ran `git diff 9727abda -- <paths>`, and
CI's checkout is shallow (depth 1), so the base commit was missing and the check reported "cannot diff against the fixed
base". The full local history hid it: OFFLINE-LOCAL was 257/257. The deploy refused at its CI gate, so production was
unchanged (d748d78). Fix-forward (owner): OF-12 runs only with `--lane`, as a local check before the release push; its
negative controls stay in the self-test. An earlier relative: ONBOARD-1-C OC-02 compared with `origin/main`, a moving ref,
and a push run failed on it; it now uses the fixed constant `MAX_BEFORE_183`.

Build: a meta-gate (offline list, with negative controls) that scans every gate in the CI offline list and fails when one
reads git history without a shallow-checkout fallback:
- `git diff` / `git log` / `git show` / `git merge-base` / `git rev-parse` against a fixed SHA (7–40 hex) or `origin/main`,
  `origin/<branch>`, `HEAD~N`, `FETCH_HEAD`;
- unless the same file runs that read only behind a lane flag (such as `--lane`), or first checks for the commit
  (`git cat-file -e <sha>^{commit}` or `git rev-parse --is-shallow-repository`) and then reports SKIP with a reason, never
  PASS.
Check it against the OC-02 and OF-12 patterns (both must be caught in their old form and pass in their current form), and
list today's offenders before it blocks anything.

## AUTH-IP-FORWARD (owner, 2026-12-25 — from OTP-ATTEMPT-LIMIT): Supabase Auth limits per student, not per Worker (OPEN, HIGH, before launch traffic)

Every Auth call (password sign-in, sign-up, reset request, code check, resend, session refresh) runs on the Worker, and none
sends the student's address, so Supabase counts **all students against the Worker's address**
(docs/ops/OTP_ATTEMPT_LIMIT_STEP0.md §1, §5):
- one shared bucket each (`/token` 150 per 5 min, `/signup`…`/recover` 30 per 5 min, `/verify` 30 per 5 min): a busy hour, or one
  attacker, answers "too many attempts" to everyone;
- per-attacker password guessing is limited only by Turnstile (OTP-ATTEMPT-LIMIT covers e-mail codes only).

**Fix (its own lane):**
- a Supabase **secret key** (`sb_secret_…`, a new Worker secret) used ONLY for Auth calls, never for `.from()` / `.rpc()` /
  Storage (with no session it would act as the service role);
- `Sb-Forwarded-For` set from `CF-Connecting-IP` on those calls;
- the owner turns on Authentication → Rate Limits → "Enable IP address forwarding" (DEPLOY-BEFORE-ACTIVATE: the code first);
- gates: the key never reaches a non-Auth call, and the header carries only Cloudflare's address.

Until then: the owner's dashboard raise of the per-IP limits (after OTP-ATTEMPT-LIMIT is live) trades shared-bucket lockouts
against the direct-API path (an attacker calling Supabase's `/verify` directly is counted by their own address under that
same limit): keep the raise modest.

## PASSAGE-GROUPS (owner, 2026-12-26): one passage shared by a set of questions (SSC RC / cloze) — P1 RELEASED 26 Dec 2026 (190 applied 17:28:42Z, main+prod 4fa3f865, dispatch 51990382704 green); P2 (192) later

**P2 Step 0 (27 Dec 2026, read-only): ANSWERED** (owner's 8 answers in the report's §9; P2a builds after the lesson-embed fix is pushed; 192 on "go DB"). Report `docs/ops/PASSAGE_GROUPS_P2_STEP0.md`; migration 192 reserved.
- Gap found: lesson question embeds (`reference-catalog.ts:34`) skipped the servable check (passage and time-sensitive).
  **LESSON-EMBED-SERVABLE (owner 27 Dec 2026): BUILT, waits for "release".** The check refuses PASSAGE_SET /
  TIME_SENSITIVE. Gate `scripts/test_lesson_embed_servable.cjs` (7/7, 2 negative controls) is in the offline list. No
  migration, no dispatch (SPEED-RULES-1); the nightly is the proof.
- **P1-LIVE-OWN-ROWS (owner 27 Dec 2026, found in the red nightly 52030159159): FIXED, local.**
  - PASSAGE-GROUPS-P1-LIVE P-3 / P-9 compared whole-table passage counts with a fixed 0 / 1. After the owner's import on
    26 Dec (24 sets, 117 set question versions, all PUBLISHED) they failed. A gate flaw, not the data.
  - They now compare with their own BEFORE inside the gate's transaction (delta 0 / +1), as strict as before.
  - Offline PG-10 pins this, with 2 negative controls.
  - Live run on 27 Dec, rolled back: 20 passed, 0 failed. The counts afterwards were unchanged (24 / 24 / 117).
  - Ships in the same push as LESSON-EMBED-SERVABLE, which is HELD until QS-MFASESSIONGONE-400 is explained or a nightly is
    green on both shards.
- **The 24th set** (not from the import chat's files; the owner checks it in admin; nothing changed):
  - passage `5f16be64-95a4-45e8-a00c-217a2161a086`, version `968b69e9-9f4e-43da-8cf7-64c22dd2330c`;
  - cloze, key `CGL26-1007-S3-TECH`, no title, 2 questions, SSC CGL 2026, English, PUBLISHED;
  - created 26 Dec 20:41:48Z, the first set imported, before the 23 RC sets of 5.
- Recommended order: the fix → P2a (mocks, result, vault display; servable unchanged) → P2b (practice, drill, Memory
  Lock; servable lifted).
- 8 open questions are in its §8.

Today each CSV row repeats the whole passage in `question_text` and rows over 2,000 characters are skipped. Step 0
(read-only): docs/ops/PASSAGE_GROUPS_STEP0.md. Proposed: `passages` + `passage_versions`, link on
`question_versions.passage_version_id` + `passage_position`; set reviewed, published, revised and moved into a mock as one
block; importer `passage_key` + `passage_text` (first row only), all or none per set. P1 = model + importer + admin review
(**migration 190**, served nowhere); P2 = mock/practice display (**migration 192**). Owner answered all of §8 on 26 Dec
(report §9: one-set review, set skipped on a bad row, contiguous rows, no passage images in P1, desktop two-column exception
to EXAM_UX_V1 §1.2, max sets per section = per-pattern setting with default 2). Mockup approved (rule 127) and "go" for P1 on
26 Dec. **P1 BUILT, local** (branch feat/passage-groups-p1, report §10): migration 190, importer sets, Review drawer for a
set, gates PASSAGE-GROUPS-P1 (offline) + PASSAGE-GROUPS-P1-LIVE (dbtail) + the local-copy gate 27/27. Four security /
data-integrity gate changes wait for the owner's OK (R-08, QBKEY1 K-6, U-07 re-pin, SERVICE-ROLE-RPC-GRANTS pin). **Order:** 189 applied → "go DB" →
190 applied + live gates + read-only count → "release" → one full dispatch. Follow-ups in §10.5 (Bank link to a set, purge
path for passages, live time re-pin). P2 (192) later.
**Migration numbers (owner, 2026-12-26):** 190 = PASSAGE-GROUPS P1; **191** = Extra e-mail; **192** = PASSAGE-GROUPS P2.

**Owner, 26 Dec 2026: the four gate changes are approved by name** (R-08, QBKEY1 K-6, U-07 + CF-IMAGES-HEALTH U-14,
SERVICE-ROLE-RPC-GRANTS); any other security-gate diff means stop and ask.

**Release order (owner):**
1. IMPORTER-MESSAGES pushes first, because P1 is built on it.
2. 190 is applied only after 189, on "go DB".
3. At `--pre`, list every gate on main that would go red once 190 is applied (the lesson from Part B).
4. Apply 190 and push P1 in the SAME window, finishing before the next nightly (21:00 UTC), with ONE dispatch
   (admin_mfa=true).
5. Re-pin the live gate's CI time from that dispatch.

## PASSAGE-PURGE (owner, 2026-12-26 — PASSAGE-GROUPS P1): a content purge must remove orphan passage rows (OPEN; before the next purge)

- **Why:** the content purge (migration 169) deletes a set's question versions and questions. It leaves the passage and
  its passage versions behind, because 190 refuses to delete a passage version (published versions are immutable).
- **Do:** give the purge a path for passages: delete a passage and its versions once no question version points at them,
  in the same transaction and with the same guards as the purge. Add a gate that leaves no orphan passages, with a
  negative control.

## BANK-OPEN-SET (owner, 2026-12-26 — PASSAGE-GROUPS P1): open a passage set from the Question Bank (OPEN)

- **Why:** a set question opened from the Bank cannot be revised alone. The database refuses with
  `QF_PASSAGE_SET_ONLY` and shows the database's words. A set is edited from the Review drawer.
- **Do:** in the Bank, show that a question belongs to a set, with plain words and a link that opens the set (Review drawer
  or its own set page). No change to the set rules.

## MIGRATION-NUMBERS (owner, 2026-12-25): 186 = OTP-ATTEMPT-LIMIT; ONBOARD-FIX-1 Part B = 187 (profile data) + 188 (deletion)

Owner decision while building OTP-ATTEMPT-LIMIT: its counter takes **186**. ONBOARD-FIX-1 Part B, planned as 186 + 187
(docs/ops/ONBOARD_FIX_1_STEP0.md), becomes **187** (profile: phone check, study time, Post-graduate) and **188** (deletion:
15 days, survey). The ONBOARD-FIX-1 lane records it in its own docs; one DB lane at a time.

## S-9-LIVE-ONCE (owner, 2026-12-25 — from MFA-LIST-400-FIX): run NAV-1 S-9 against the live project once (OPEN)

MFA-LIST-400-FIX moved NAV-1 S-9 (`scripts/live/test_nav1_student.cjs`, a manual gate, not in CI) to a THROWAWAY student
(`scripts/live/_throwaway-student.cjs`: nav-signout-<12 hex>@example.test, 18+ flag, no password, removed through
`guardedDeleteUser`; old leftovers swept first). It is proven offline only (NO-SHARED-SIGNOUT, mocked Supabase). **Owner-approved
one-off:** run the gate once against the live project (couragelibrary-next) and confirm that S-9 passes, that the throwaway
account is created, and that it is gone afterwards (no `nav-signout-*@example.test` user left; count only, no e-mail or id
printed). It creates and deletes one auth user, so it is a DB write: backup (`--resilient`) + one TLS check first, no CI run
in progress or queued (CI-DB-WAIT), never in parallel with another live gate. A local server against the live project, as the
gate's own setup; no production sign-in by the lane beyond this throwaway account.

## FORM-VALIDATION-2 (owner, 2026-12-24 — from FORM-VALIDATION-STYLE): our own field messages on four more student forms (OPEN)

The same style as FORM-VALIDATION-STYLE (noValidate, `useFieldCheck` in `components/forms/field-check.ts`, error style B,
shown on submit or when leaving a filled field, focus on the first problem, aria-invalid + aria-describedby, server
checks unchanged) for: the community reply box (`app/(site)/community/[id]/thread-client.tsx`), new thread title + body
(`app/(site)/community/new/new-thread-client.tsx`), the support ticket form (`components/support/ticket-form.tsx`) and the
mock-test start form (`app/(site)/mock-tests/[id]/page.tsx`). **Messages for the owner's approval first.** Gate: move each
form from LATER to STUDENT_FORMS in `scripts/test_form_validation_style.cjs` (V-1) with its messages pinned (V-2).
Not in scope (owner decision): the institutes batch forms and the expo feedback form stay as they are.

## PRIVACY-1 Phase A — self-serve account deletion (owner, 2026-12-21: mockup #127 approved): 181 APPLIED to production 23 Dec 2026 17:06Z; waits for "release"; both switches OFF

- **What:** migration 181 + 5 screens + restore gate + daily erase job. Details: `docs/legal/ACCOUNT_DELETION_DESIGN_2.md`.
  - Behind `ACCOUNT_DELETION_ENABLED` (default off) and the repository variable `ACCOUNT_ERASE_ENABLED`.
- **Local proof (port 54331, throwaway PG17):**
  - 181 applied; PRIVACY-181-LIVE ALL PASS, including the failure / retry path.
  - SECDEF ratchet 8/8; RLS gate 6/6 (6 skipped: QA identities).
  - Rollback round trip with data unchanged; a second apply is refused.
  - 5 broken migration copies each fail their own check.
- **Apply record (owner "go DB", 23 Dec 2026, after AUTH-HARDEN-1 landed: dispatch 51343770734 green):**
  - Rebased on main 9471e06f. Auth caps re-measured: signup 123,905 B of 124,007, forgot-password 119,289 B of 119,399; no raise.
  - The delete-confirm form follows AUTH-HARDEN-1: Turnstile on the password path only, none on the delete-by-Google path
    (decision 2); PRIVACY-1-A PA-03 re-pinned with the owner's OK (23 Dec).
  - Offline 249/249, server-checks 10/10 (before the apply).
  - CI-DB-WAIT → backup `pre-181-2026-12-23T17-02-53-resilient` (verified 100%, no session left open) → TLS 3/3 public roots
    (GitHub, Cloudflare, Supabase) → PRIVACY-181-LIVE `--pre` ALL PASS (26; team MFA flag ON; R-9 refuses team / staff /
    Owner at AAL1 and AAL2; AAL2-FIXTURE clean) → baselines PAY1 public reads + USERNAME-1 ALL PASS → dry-run OK → APPLIED + ledger 17:06Z.
  - Verify (production, one at a time): PRIVACY-181-LIVE ALL PASS (25 + E-5 SKIP by design, 40 s); PAY1 public reads and
    USERNAME-1 ALL PASS on the replaced fn_public_identities; SECDEF ratchet 8/8, SECDEF-S2-1 7/7; db:types:check OK.
  - Post-apply change: markers removed, types regenerated (181's objects only), TYPES-1:C-PRIVACY-181 removed (typed
    client), SERVICE-ROLE-RPC-GRANTS 4 calls quarantined → session (3) / service_role (1), PRIVACY-181-LIVE in the dbfree shard.
- **Released 23 Dec 2026:** main + production 3c89a336 (57921407 + the route-entries pin fix-forward). Dispatch 51417945407 red →
  **INC-11** (`docs/ops/incidents/INC-11.md`): 181's Deleted-user row had 4 NULL token columns, so Supabase Auth's
  admin listUsers / getUserById returned 500 from 17:06Z. **Migration 185** (owner GO) applied 20:30Z: listUsers and
  getUserById 200; PRIVACY-185-LIVE (whole row shape + Auth admin API) and PRIVACY-181-LIVE A-1 / A-2 joined the gates.
- **Next:** push 185's change, rerun ONLY the failed jobs of 51417945407; then the switches, after a probe run.
- **Owner decisions (21 Dec):** one shared "Deleted user" account; interim wording "Payment records and invoices are kept as the law requires." (final after the CA); the approved security-gate changes are listed in the design doc §6.
- **DB slot order:** RBAC R-M → RBAC-RB (180) → PRIVACY-1 (181).

## GATE-SEARCH-WIDE (owner, 2026-12-23 — PRIVACY-1): when a migration changes functions, also run every gate that searches ALL function bodies (OPEN)

- **Why:** migration 181's `--pre` round ran 181's own gate and the gates naming its functions (`grep -l fn_name`), but
  not RBAC-SWITCH-LIVE: its W-1 searches the text of EVERY function for the old role checks without naming any. A
  comment in `fn_request_account_deletion` matched, and only the release dispatch 51417945407 found it (W-1 now
  searches code only: SQL comments ignored, strings kept, 8 controls).
- **Do:** when a migration creates or changes a function, also run (`--pre`) every live gate that scans all function
  bodies or all policies (W-1 style), not only the gates naming the function. Keep that list in
  `docs/database/MIGRATION_RUNBOOK.md` (RBAC-SWITCH-LIVE W-1, the SECDEF ratchet, …) with an offline check that it is
  complete (every live gate reading `pg_get_functiondef` / `prosrc` / `pg_policies` without a name filter is listed).

## ROUTE-ENTRIES-PER-ROUTE (owner, 2026-12-23 — PRIVACY-1): fewer Next route entries for the deletion flow (OPEN; do it in WORKER-SIZE-TRIM-2)

- **Why:** the PRIVACY-1 push 57921407 failed WORKER-SIZE-RATCHET in worker-probe (run 51399657751): `route-entries`
  8,172 KiB > limit 8,093 (pin 7,708 + 5 %); main 9471e06f was 8,082 KiB (227 routes). The 5 deletion routes
  (`/settings/account/delete`, `/settings/account/delete/confirm`, `/account/deleted`, `/account/restore`,
  `/api/cron/account-erase`) add +90 KiB, about 18 KiB each. Owner approved the pin raise to 8,172 KiB (raises entry,
  23 Dec 2026).
- **Check:** whether the 5 routes can share one route segment (e.g. one dynamic page that picks the screen, or the
  pending + restore screens on one route) so there are fewer entries, without changing the approved flow (#127), the
  restore gate, the noindex / signed-in route lists or the erase job's auth. If it saves the entries, lower the pin in
  the same change.

## WHOLE-COUNT-RACES (owner, 2026-12-26 — review after ADMIN-DATA-Z1-RACE): other live gates that compare counts not limited to their own rows (HIGH items BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release"; the LOW list stays OPEN)

Parallel jobs: live-journeys + live-gates db / dbfree / security / pages run together; dbtail and live-serial run after
them (not exposed). Transactions are READ COMMITTED, so another job's commit is visible between two counts.
- **HIGH: RLS** (db shard): `scripts/test_sec_hotfix4_rls.cjs:289` counts 10 whole tables and compares them with anon /
  student / staff counts (:346, :359, :361, :366, :372). `exam_knowledge_documents` and `exam_doc_versions` are committed
  and deleted by ADMIN-SEC-1-LIVE (security shard, `scripts/live/test_admin_sec1_knowledge_approve.cjs:138`). The window
  is milliseconds per table.
- **HIGH: SECDEF-S2-1** (security shard): `scripts/test_secdef_s2_1.cjs:70-76` snapshots coin_ledger / gamification_events
  / learning_activity_events of the shared QA users and compares (:100, :120). live-journeys CLEANUP deletes qa-student rows in
  those tables, and LESSON-PERF-B3-LIVE (db) commits qa-student activity rows. The window is under a second.
- **Same race, not a count:** LESSON-PERF-B3-LIVE (db) commits qa-student lesson progress / reading / activity rows and then
  asserts them, while journeys' cleanup-student deletes ALL qa-student rows of those tables.
- **LOW** (no parallel CI writer found; production traffic and the crons could still write, since CI uses the production
  project):
  - PAY1-P1-LIVE Z-1
  - GAP2-4A
  - SYLIMPORT1
  - EXAM-NOTE-PROMPT-1-LIVE
  - LAUNCH-MODE-1-LIVE
  - CA1-TAXONOMY-LIVE
  - CA5-COURSES C-2 / PUBLISH-CONFIRM Z
  - USERNAME-1-LIVE
  - OTP-ATTEMPT-186-LIVE (real e-mail-code sign-ins write otp_attempts)
  - CONTENT-PURGE-169 --post
  - AUTH1-2B1-LIVE
  - ADMIN-D1-D2
  - PAY1-PUBLIC-READS-LIVE
  - the AAL2 helper's mfa_factors count
- **Do:** the same treatment as Z-1: count only the gate's own rows, or take both counts in one statement.

## ADMIN-DATA-Z1-RACE (owner, 2026-12-25 — ONBOARD-1 Phase C dispatch): Z-1 must count only the gate's own fixtures (CLOSED 26 Dec: main 34f969b5; Z-1 43/43 in nightly 51872813145 and dispatch 51875687563)

- **Built (owner-approved by name, 26 Dec):** Z-1 counts fixture-prefix categories, 2100 cycles and the gate actor's audit
  rows only, and the FAIL line prints `before → after` per count (run-quiet still shows only the id in CI). There are 6 Z-1c
  negative controls inside the rolled-back transaction. Another gate's category / another actor's audit row (each inserted in a savepoint) do NOT trip Z-1.
  For cycles, no insert is possible outside the db shards (LIVE-ISOLATION-1: a cycle write needs its own CYCLE_YEARS year).
  So other years' existing cycles are shown excluded, and the gate's own uncommitted AD-4 cycle DOES trip. A leaked fixture category / own audit row DO trip.
  Local run against the project 43/43; pin ADMIN-DATA-1-LIVE 37 → 43.

- **Why:** dispatch 51635978766 (attempt 1, main 54e7c473) went red on ADMIN-DATA-1-LIVE Z-1 only (live-gates security
  shard). Z-1 compares WHOLE-TABLE counts of `exam_categories`, `exams`, `exam_cycles` (+ the gate actor's audit rows)
  read outside its rolled-back transaction. live-journeys runs in parallel and, by design (E2E-FIXTURE-MOCK, owner
  decision E2, 10 Dec 2026), keeps ONE committed QA fixture mock per run: `scripts/e2e/_e2e-fixture-mock.cjs create`
  (via `scripts/live/_qa-mock.cjs:96`, an `exam_cycles` row on the inactive QA exam) at the start of the journeys and
  `… delete` (`_e2e-fixture-mock.cjs:228`) at the end. In attempt 1 ADMIN-DATA-1-LIVE ran 17:55:49–17:57:10Z and
  E2E-FIXTURE-DELETE finished at 17:56:06Z, inside that window: `exam_cycles` before − 1 = after. Nothing of the gate
  persisted (read-only check after the run: 0 fixture categories, 0 cycles of year 2100, 0 gate audit rows). The
  committed fixture is expected; the whole-table count is the fragile part.
- **Again 25 Dec:** dispatch 51851147090 (main bcae3693, CI-COST-1 proof) red on Z-1 only: ADMIN-DATA-1-LIVE ran
  21:51:08–21:52:10Z, E2E-FIXTURE-DELETE finished 21:51:40Z. Read-only check afterwards: nothing of the gate persisted.
  Since CI-COST-1 every live job starts after the one `live-build`, so shard timings differ from before — fix this first.
- **Do:** Z-1 counts only what the gate itself can leave behind: categories with the fixture slug prefix
  (`qa-admin-data-1-fixture`), cycles of its fixture year (2100), and audit rows of its actor
  (`admin-data-1-gate@courage-library.test`) — not whole tables. Negative controls: a committed row of another gate
  (an unrelated cycle / category inserted between the two counts) must NOT trip Z-1; a leaked fixture category, a
  leaked 2100 cycle and a leaked actor audit row must each trip it. Print the before / after numbers in the FAIL line
  (run-quiet keeps only the check id). Same review for other gates that compare whole-table counts across a run while
  live-journeys writes committed rows (CI-LEAN-2 CONFLICT_MAP / LIVE-ISOLATION-1 I-2 do not cover count-only readers).

## WORKER-SERVER-CHUNKS-TREND (owner, 2026-12-24 — ONBOARD-1 Phase C): find what grew in server-chunks (OPEN)

- **Why:** before ONBOARD-1 Phase C, main ae17aaf1 already had `server-chunks` at 4,542 KiB (CI push run
  51591510301), 99% of its limit 4,583 (pin 4,365 KiB + 5 %, set 19 Dec 2026 by WORKER-SIZE-TRIM). Phase C added
  +69 KiB (settings / profile client components and copy) and the owner raised the pin to the measured 4,611 KiB for
  that lane only (with maxRoutes 240 → 245 and manifests 747 → 822 KiB; raises entries in
  `scripts/ci/worker-size-ratchet.json`). The +177 KiB between 19 and 24 Dec came from other lanes, unexplained.
- **Do:** compare the `server-chunks` inputs of the OpenNext metafile
  (`.open-next/server-functions/default/handler.mjs.meta.json`, inputs under `.next/server/chunks`) between the
  pin build (25464ab5 + A + B1) and current main; name the lanes / packages / shared modules that grew; move what can be
  split or lazy-loaded; lower the pin in the same change if it shrinks.

## ANSWER-STATS-BEFORE-ERASE (owner, 2026-12-21 — PRIVACY-1): keep the answer statistics of erased accounts

- **Why:** the erase job re-points practice answers to the one shared "Deleted user" account and deletes the ones that collide (same question version), so per-question answer counts (#105 IRT calibration) would lose those answers.
- **What:** before the re-point, add the erased account's answers to an aggregate per question version (counts only, no user id), and let the calibration read the aggregate + the live rows.
- **When:** with or before #105; a new migration (never edit 181 once applied).

## VERCEL-REMOVE-1 (owner, 2026-12-21): RELEASING 22 Dec IST (train position 4, after LEARN-CANONICAL); shared dispatch = the 21:00Z nightly on the final commit

Built: `vercel.json` deleted (the cron is `wrangler.jsonc` triggers.crons; EXAM-FINALIZE-1 E-06 checks it and that
vercel.json stays gone) · `VERCEL_ENV` → `APP_ENV`, same behaviour: the deploy sets `--var "APP_ENV:production"`; the
live-key payment guard (`config/payments.ts`) and all 21 fixture 404 guards read `APP_ENV` (ADMIN-UX-12's page lacked
the production half — it was closed by EXAM_UX_FIXTURE alone — now the same guard as the other 20) · DEPLOY-GATE-1: G-5
refuses `VERCEL_ENV` at upload; G-19 refuses `VERCEL_ENV` in app code; G-20 FAIL-CLOSED (owner, security): with APP_ENV
missing every fixture page + fixture action 404s / refuses, no fixture route is built without EXAM_UX_FIXTURE=1, the deploy
and wrangler vars never set EXAM_UX_FIXTURE, an approved live Razorpay key is refused unless APP_ENV is exactly
"production", and both deploy smokes (staged + post-promotion) assert fixture pages 404 on production (4 today) — 11
"APP_ENV unset" negative controls · privacy §2.2 processors = Supabase, Cloudflare, Google ("Sign-in, only if you choose
Continue with Google"), ZeptoMail (Zoho), Razorpay; no Meta row (no Meta integration) · CLAUDE.md + MIGRATION_RUNBOOK TLS
check: GitHub, Cloudflare, Supabase (owner OK) · stale Vercel comments fixed.
**At release:** `LEGAL_LAST_UPDATED` = 2026-12-22, the push date in India (owner: "Last updated" = release
day), offline list, push in the queue; no separate dispatch — the 21:00Z nightly on the final commit is the shared one (owner). Prod check after deploy: the
post-promotion smoke's fixture 404 lines.
Owner, after the release (dashboards): delete `VERCEL_ENV` from the Cloudflare dashboard vars if present (keep_vars) ·
pause / delete the Vercel project · remove the GitHub secret `VERCEL_AUTOMATION_BYPASS_SECRET` and any `VERCEL_*` in
.env.local.

## VERCEL-TOOLS-CLEANUP (owner, 2026-12-21 — from VERCEL-REMOVE-1): remove the Vercel-only tools

`scripts/ci/pre-promotion.cjs` (helpers for the retired deploy-smoke.yml; its self-test is DEPLOY-GATE-1 G-7),
`scripts/ops/vercel-env-names.cjs` (PAY-1 B7-04 reads it), the PAY-1 B7 run sheet `scripts/live/test_pay1_b7.cjs`
(Vercel preview alias + bypass header; gate test_pay1_b7.cjs pins it), the anonymous smoke's `--bypass` mode and the
log-scan bypass patterns (keep the secret-name scan until the GitHub secret is deleted), `.gitignore` `.vercel`.
Each removal updates the gates that pin it in the same change. Offline only; a security-adjacent lane (log-scan, smoke) →
owner decides on a dispatch.

## APP-COMMIT-SHA (owner, 2026-12-21 — from VERCEL-REMOVE-1): VERCEL_GIT_COMMIT_SHA → APP_COMMIT_SHA

The deploy sha var: `cloudflare-deploy.yml` (--var), `worker.ts` (x-cl-version), `lib/deploy/version.ts` (/api/health),
`lib/deploy/version-header.ts`, wrangler.jsonc comment; gates DEPLOY-GATE-1 (G-5, G-15) and TYPES-1 B6 pin it.
Deploy + read in ONE commit (the version proof must not go blank); rollback note: a rollback to an older version still
carries the old var name, so /api/health keeps working only if the reader accepts both for one release.

## MFA-LIST-400-INTERMITTENT — qa-staff factor list returns 400 in some shards (owner 2026-12-21)

**Priority HIGH (owner 2026-12-24):** next after ONBOARD-1 Phase C, as its own small CI-only lane.

**Status: CLOSED 2026-12-25 (owner rule: fully green proof dispatch = closed, main unfrozen).** MFA-LIST-400-FIX on main
+ prod d748d782 (push ci-gates 51706761914, deploy 51706761892, startup 28 ms). Proof dispatch 51709974632 (admin_mfa=true,
no rerun exception) GREEN on attempt 1, all 13 jobs; QA-SESSION-PROBE 4/4 with warns 0 in all six shards; zero
`QS-MFASESSIONGONE` events (no WARN QS-MFASESSIONRETRY anywhere: every live gate's warns equal the pre-fix dispatch
51666867095). Nightly 51697984447 (pre-fix, 9727abda) had been red on this signature. If it recurs: one QA identity per
shard (owner, next step). Details at the end of this entry.

- **Root cause (read-only investigation, 2026-12-24):** Supabase Auth itself. Every successful TOTP verify runs
  `InvalidateSessionsWithAALLessThan(user, aal2)` inside the verify transaction (supabase/auth `internal/api/mfa.go`,
  verifyTOTPFactor): it DELETES every session of that user whose aal is below aal2. The live shards start in the same
  minute and each mints a fresh AAL1 session for qa-admin / qa-staff (magic link) and then verifies TOTP
  (QA-SESSION-PROBE in 6 shards, MFA-SIGNOUT-LIVE, any cache miss). Shard B's verify deletes shard A's AAL1 session in
  the seconds between A's mint and A's verify, so A's setSession / listFactors returns 400 `Auth_session_missing`.
  The step retry cannot recover: it reuses the same (deleted) token pair. Cached AAL2 sessions are not affected (aal2 is
  not below aal2), which is why only fresh mints fail.
- **Ruled out:** global sign-out in the gates (every gate / helper `signOut` is `scope: 'local'`, pinned for qa-session.cjs
  by test_qa_session.cjs); direct deletes of real auth.sessions / refresh tokens (the AAL2 helper and
  MFA-SESSION-BOUND-LIVE only touch their own fixture rows inside BEGIN … ROLLBACK); project session settings
  (Management API read: single session per user OFF, time-box 0, inactivity timeout 0).
- **Latent hazard found:** `scripts/live/test_nav1_student.cjs` S-9 clicks the app's Sign out (`logoutAction` →
  `signOut({ scope: "global" })`) as the shared qa-student: it ends every qa-student session everywhere. Not in CI today
  (manual run only), but it would break any running shard.
- **Fix (proposed, owner to approve in the lane):** (1) `elevateToAal2`: on a set-session / list-factors failure, mint a
  FRESH AAL1 session (new magic link) before the next attempt instead of reusing the dead pair, and verify right after
  the mint; (2) a static gate: no `signOut()` without `scope: 'local'`, no `scope: 'global'/'others'`, no
  `auth.admin.signOut` and no app Sign-out click on a shared QA identity in scripts/live, scripts/e2e, scripts/ci
  (S-9 moves to a throwaway stub or a reviewed exception); (3) optional: fewer concurrent fresh mints (probe once per
  job, reuse the cached AAL2 session). `QS-MFACODEREJECTED` (dispatch 50847259007) is a different signature and is not
  explained by this; keep it in the entry.

- **Seen:** R-M dispatch 50780404309 (admin_mfa=true, bd714bd8). qa-staff reached AAL2 in the security, pages and journeys
  probes, but `mfa.listFactors` returned HTTP 400 (`QS-MFALISTFAILED-400`) in 2 places: QA-SESSION-PROBE in shard
  dbfree, and SMOKE-STAFF-CONTENT in shard pages. Same secret, same factor (1 verified / 0 unverified).
- **Seen again, flag OFF:** nightly 50954385701 (b93313a7, 2026-12-22 02:29Z), shard pages only: QA-SESSION-PROBE 2/4
  (`QS-MFAVERIFYFAILED-500`, `QS-MFASETSESSIONFAILED-400`, Q-03); every other shard and job green. The owner ruled it
  a flake for the DESIGN-V2-1 P2 release (2026-12-22). The 3-attempt retry in `qa-session.cjs` is on main since
  67572b78 (2026-12-22, CI-only fix below).
- **Seen again:** train dispatch 51040732734 (f4674ccb, flag OFF) attempt 1: live-journeys QA-SESSION-PROBE
  (`QS-MFALISTFAILED-400`, `QS-MFASETSESSIONFAILED-400`, Q-03) and pages SMOKE-ADMIN-PAGES (`QS-MFACODEREJECTED`); the
  owner-ordered rerun of the two jobs was green (attempt 2).
- **Seen again (flag ON):** RBAC-RB dispatch 51208571607 (d25fffff, admin_mfa=true, 2026-12-23) attempt 1, shard pages
  only: QA-SESSION-PROBE 2/4 (`QS-MFASETSESSIONFAILED-400`, `QS-MFALISTFAILED-400`, Q-03); DIAG `QS-MFASTEPFAILED`
  step=setsession and step=listfactors, both status=400 code=other (no named Auth code). The same probe passed 4/4 in
  live-journeys of that run. Owner-ordered rerun of the pages job green (attempt 2); GATE-COUNTS 117/117.
- **CI-only fix (ci/mfa-retry-smoke, owner 2026-12-22):** `elevateToAal2` retries a REFUSED code up to 3 attempts (exact ms
  to the next 30 s step + random 2–12 s) and prints one safe line per refusal (`DIAG QS-MFAREFUSED attempt status code`,
  WARN `QS-MFARETRY` on recovery). A failed set-session / list-factors step is NOT retried (those are most of the 400s
  seen) but now prints `DIAG QS-MFASTEPFAILED step=setsession|listfactors status code` — the Auth error code only. Pinned
  by AUTH-HARDEN-1 H-11b (11 broken copies caught). Next: read the first logged codes, then decide a fix for the 400s
  (e.g. refresh-token reuse across gates of one job) — owner decision.
- **MFA-STEP-RETRY (CI only, owner 2026-12-23):** the set-session and list-factors steps are retried too (both again on
  a fresh client, 3 attempts in all, a random 2–12 s between) and each failed attempt prints `DIAG QS-MFASTEPFAILED step
  attempt status code text` — `text` is Supabase's error text as plain words only (no digits, dashes, @, URLs, tokens or
  words of the TOTP secret, ≤ 40 characters); WARN `QS-MFASTEPRETRY` on recovery. Pinned by AUTH-HARDEN-1 H-11b (17
  broken copies caught: no retry, unbounded retry, fixed wait, raw text / secret in the log …). The next dispatch proves it;
  the entry stays OPEN until the cause is known — read the first `text=` values.
- **Seen again (flag ON, first `text=` values):** PAY-1 P1 dispatch 51596386273 (ae17aaf1, admin_mfa=true,
  2026-12-24) attempt 1, shard db only: QA-SESSION-PROBE 3/4 (`QS-MFASETSESSIONFAILED-400`, Q-03). DIAG `QS-MFASTEPFAILED`
  step=listfactors attempt=1, then step=setsession attempts 2 and 3, all status=400 code=other **text=Auth_session_missing**,
  so the retry on a fresh client did not recover. Every other gate and job green; the owner-ordered rerun of the db job
  was green (attempt 2). Points at the session being gone server-side (not a code or rate problem).
- **Not yet known:** why. Candidates to check: parallel shards signing in the same QA identity at once, an Auth rate
  limit answered as 400, or a session invalidated between sign-in and listFactors. Read the response's error code
  (never the token) in `elevateToAal2` before changing anything.
- **Why it matters:** with the team MFA flag ON, a 400 here fails every staff gate in that shard. A security-path gate,
  so it is not a SPEED-RULES-1 "flaky non-security gate".
- **Seen again (owner 2026-12-21):** post-flip dispatch 50847259007, shard live-journeys: QA-SESSION-PROBE
  `QS-MFACODEREJECTED` + Q-03 (16:35:59 → 16:36:35 Z, 36 s = the first code rejected, one wait to the next 30 s step, the
  fresh code rejected again → MFA_CODE_REJECTED). The other five probes passed in the same minute (pages 16:35:42, security
  16:35:52, dbfree 16:36:19, db 16:36:27), all with the same QA secrets.
- **totp.cjs time-step check (21 Dec): correct.** RFC 6238 Appendix B SHA-1 vectors 6/6; the code changes exactly at a
  30 s multiple and is stable inside the step; `secondsLeft` is right at both edges. A step boundary cannot explain the
  second rejection either: the retry computes a fresh code one second into a new step. What the timeline does fit: several
  shards verify the same factor with the same code in the same 30 s step, and the retry wakes every rejected shard at the
  same second of the next step. Whether Supabase Auth refuses a code another session already used is NOT yet known.
- **Seen again (24 Dec 2026, nightly 51478440276 on d8c8d445):** shard db only, QA-SESSION-PROBE `QS-MFACODEREJECTED-400`
  + Q-03 at 01:05:05Z, diag `QS-MFAREFUSED` attempts 1–3 status 400 code=other; the other five probes passed in the same
  minute (dbfree 01:04:49Z). Same pattern as 21 Dec. Still OPEN; a security-path gate, so it blocks.
- **Seen again (24 Dec 2026, FORM-VALIDATION-STYLE dispatch 51666867095 on 9727abda, admin_mfa=true):** shard db only,
  QA-SESSION-PROBE `QS-MFACODEREJECTED-400` + Q-03 (3/4), DIAG `QS-MFAREFUSED` attempts 1–3 status=400 code=other; every
  other job green. Owner-ordered rerun of the db job green (attempt 2).
- **Corrected root cause for `QS-MFACODEREJECTED` (read-only, 24 Dec 2026): NOT a refused code — the same deleted session.**
  supabase-js (auth-js 2.109.0, `lib/fetch.js` handleError) turns the server's 403 `session_not_found` ("Session from
  session_id claim in JWT does not exist") into `AuthSessionMissingError`: status 400, NO error code. That is exactly the
  "400 code=other" of QS-MFAREFUSED (and of the earlier QS-MFASETSESSIONFAILED / QS-MFALISTFAILED, text=Auth_session_missing).
  Ruled out: (a) replay — verifyTOTPFactor validates with `totp.ValidateCustom` (30 s period, skew 1) and keeps no list of
  used codes; a wrong or reused code is 422 `mfa_verification_failed` WITH a code; (b) runner clock skew — would also be
  that 422 (skew is now logged anyway); (c) same window — the 3 attempts already ran in 3 different 30 s windows with a
  fresh code each, but all on the same deleted session, so they could never recover. The 21 Dec open question ("does
  Supabase refuse a code another session already used?") is answered: no.
- **Fix — MFA-LIST-400-FIX (owner approved 2026-12-24, items 1–7; CI-only):**
  1. `elevateToAal2`: a gone session (AuthSessionMissingError / session_not_found) at set-session, list-factors or verify is
     never retried on the same tokens; the next round mints a FRESH AAL1 session (new magic link) and verifies right after,
     at most 3 rounds, a random 2–12 s before each mint (DIAG `QS-MFASESSIONGONE`, WARN `QS-MFASESSIONRETRY`, else
     `QS-MFASESSIONGONE-400`). A refused code (422) and other step errors keep their old paths.
  2. One fresh AAL2 sign-in per identity per job: the probe's Q-03 uses the job cache (proven usable with getUser).
  3. DIAG lines carry `window` (TOTP steps since the first code), `err` (error class), `text` (plain words) and `skew`
     (server Date − local clock, whole s). No codes, secrets, tokens, e-mails or ids.
  4. Gates: AUTH-HARDEN-1 H-11b (re-pinned, 18/18 controls) + H-11c (17/17), QA-SESSION Q-18 (real qaSession: deleted
     session → fresh magic link → AAL2; control).
  5. NO-SHARED-SIGNOUT (offline, new): scripts/live, e2e, ci — only `signOut({ scope: 'local' })`, no
     `auth.admin.signOut`, the app Sign out only as a throwaway student removed in a finally (22/22 controls).
  6. NAV-1 S-9 (`test_nav1_student.cjs`, manual run only) signs out a THROWAWAY student (`scripts/live/_throwaway-student.cjs`:
     nav-signout-<hex>@example.test, 18+ flag, no password, removed through guardedDeleteUser; old leftovers swept), never
     the shared qa-student. Not in CI, so the dispatch does not run it; proven offline with mocks.
  7. Shipped with this lane: the unpushed backlog notes 505dd44d + 15eeb5b4 (this entry) and 3dbe7fee (ADMIN-DATA-Z1-RACE).

## GATE-PIN-DRIFT — scripts/ci/ci-speed1-gate-pin.json is behind main for 5 live gates (found 2026-12-22)

`node scripts/ci/compare-gate-counts.cjs` on the train dispatch 51040732734 (f4674ccb): 108/113 match. Behind: QA-SESSION-PROBE
4 vs pinned 2 (in all six shards), USERNAME-1-LIVE 6 vs 5, SEC1B-LIVE 34 vs 32, SEC1C-LIVE 33 vs 30 (R-M / MFA-PIN / USERNAME-1
R-2 added checks without a pin update), SMOKE-ADMIN-PAGES 65 vs 69 (RBAC-FIX owner-only pages; fixed to 68 with /admin/mfa
on ci/mfa-retry-smoke). Fix: re-pin the four from that dispatch with a why each; no gate change. Not security-blocking (a
manual comparison tool), but stale pins hide a real drop.

## RBAC R-M — the team MFA switch (owner GO 2026-12-21; docs/auth/RBAC_FIX_DESIGN.md §6)

Order (owner): 1) QA TOTP secrets in `ci-live` (QA_ADMIN_TOTP_SECRET / QA_STAFF_TOTP_SECRET — the owner enrols qa-admin
and qa-staff at /admin/mfa and sets them; Claude never sees them) · 2) build + offline N/N, push after
DASHBOARD-READS-FIX deploys green, on the owner's "release" · 3) live dispatch admin_mfa=true, green · 4) STOP: report
backup, TLS, exact SQL, rollback; the owner confirms the Owner account has an authenticator; flip only on "go DB" ·
5) dispatch again. Security-gate rule: any security gate fails = stop and ask.
Built (local, sec/rbac-rm): `scripts/db/set-admin-mfa-flag.cjs` (dry run default, lock-out guard, one audit row
SECURITY_MFA_FLAG) + offline gate RBAC-RM. Status: step 1 waits for the owner.

## MFA-PAGE-FIX (owner, 2026-12-21): /admin/mfa reads the account's factors — RELEASED 2026-12-22 (main + prod f4674ccb; train dispatch 51040732734 green on attempt 2; /admin/mfa joined SMOKE-ADMIN-PAGES in 67572b78)

Seen 21 Dec: (1) after the factor was removed in Supabase the page still said "You're already verified" (it decided on
the session's `aal2` claim, which outlives the factor); (2) a setup never confirmed with a code was silently replaced on
the next "I have an app — next"; (3) the text key under / beside the QR — confirmed shown at every width. Fix: UI +
server read only (no DB change, no MFA rule change). The server page picks the first screen from `user.factors` of the
guard's own cached read (`firstMfaScreen`, `lib/auth/mfa-ui.ts`); new screen **Setup not finished** (code for that
factor, or **Start setup again**); a note when this session's factor was removed. Gates: ADMIN-MFA-UX-1 U-09..U-12
(negative controls) + page checks M-5 (fixture build).
Owner 21 Dec: screenshots APPROVED; SIGNIN-REDESIGN-1 S-5 re-pin of mfa-ui.ts APPROVED. Release after RBAC R-M closes:
rebase, delete the fixture `.next`, full offline list + server-checks, push on "release", ONE live dispatch (auth; may
share the day's dispatch per #141).

## MFA-FACTOR-REMOVED-SESSION — migration 184 + the AAL2 gate helper, BUILT locally (sec/mfa-session-bound), NOT applied (owner APPROVED 2026-12-21)

Owner decision 21 Dec: "Session row + factor". When the DB flag is on, `fn_team__mfa_ok()` needs token aal2 AND the
token's `auth.sessions` row (by `session_id`, same user) still aal2 AND a verified TOTP factor; a missing / malformed
`session_id` → deny. One migration replaces that one INVOKER helper (no new SECURITY DEFINER, no grant, no data).
Conditions: (1) pre-apply `test_mfa_session_bound.cjs --check-claims` (real QA tokens carry `session_id`; the gate
role may insert the fixture rows, C-4; any miss = STOP); (2) break-glass in docs/auth/ADMIN_MFA.md; (3) local tests +
negative controls (14 deny cases, 6 broken variants caught, rollback round trip) and the live sign-out check
(MFA-SIGNOUT-LIVE in CI).
Gate fix (owner APPROVED 21 Dec, second decision): the live gates that act as an MFA-verified team member used a
claim-only `aal: 'aal2'` token, refused under 184 with the flag on. ONE shared helper, scripts/live/_qa-aal2-session.cjs,
now builds a real `auth.sessions` row (+ a verified TOTP test factor only if the account has none: random secret, a bind
parameter, never printed or stored) inside each gate's rolled-back transaction. Rails: QA identities (QA_IDENTITIES.md)
or a fixture account of the same transaction only (the real Owner is refused); SAVEPOINT proves an open transaction; no
COMMIT anywhere; after the run the QA accounts' factor count is unchanged and no fixture row is left (session count exact
on --local; on the project database parallel CI jobs sign the QA accounts in, so there: our ids and marker rows gone).
Pinned by LIVE-WRITE-SCOPE Q-11 / Q-12 (scripts/test_qa_exam_guard.cjs, 12 negative controls incl. the COMMIT variant
and a non-QA account); exercised live by MFA-SESSION-BOUND-LIVE H-1..H-4. 17 gates converted; ADMIN-DATA-1 keeps its
forged unknown-sub admin token on purpose (it must be refused). RBAC-SWITCH W-5: the real Owner never gets a fixture
session, so its check is "the Owner's aal2 claim without a session row → refused (184)"; the positive Owner AAL2 case is
RBAC-178 R-8 (a stub Owner, --pre / --local). Ten gates got a `--local=<port>` mode for the local proof.
Owner APPROVED AS BUILT 2026-12-21 (third decision): the helper also accepts fixture accounts of the same rolled-back
transaction (reserved test domain only); the Owner positive case stays --pre / --local only; the 3 pinned sign-out
exceptions; the CI pass-count pins. PARKED until the R-M flip closes. Then: --check-claims (any failure = stop), backup,
TLS, dry run, owner "go DB", apply 184, push on "release", one live dispatch; confirm MFA-SESSION-BOUND-LIVE 11 and
MFA-SIGNOUT-LIVE 5 PASS lines on that dispatch.
Scope added (owner 2026-12-21, after the R-M flip; dispatch 50847259007 red): 5 more gates acted as team with an AAL1 /
no-AAL token and are converted — RLS (P-3 / P-5 / P-8), GAP2-4A, READERS, SYLIMPORT1, PUBLISH-CONFIRM-LIVE — each with a
negative control (the same token, same live session, claiming AAL1: refused with the flag on, as AAL2 with it off) and
the after-run check; all 5 got `--local` (PostgREST / schema-retired checks SKIPPED there, never counted). Local proof on
the 178 + 179 + 184 copy, flag on: all pass (GAP2-4A G-12 needs schema retired, absent locally); a copy without the
helper call reproduces exactly the CI failure set. FLAGS-LIVE was NOT a team gate: FL-2 used a random hex username, and
~6 % of those are refused by the username rules (six digits = phone-like; leet folding can spell a blocked word) —
fixed (FL-2-NAME: consonants only, 0 of 1000 refused). Audit of all 60 scripts that set request.jwt.claims:
docs/auth/MFA_TEAM_TOKEN_AUDIT.md (23 converted / 4 service-only refusal / 32 not team / 1 open), pinned by
LIVE-WRITE-SCOPE Q-13 (5 negative controls); Q-11 now also scans the root-level gates and pins SYLIMPORT1's two committed
cleanup transactions (COMMIT_EXCEPTIONS: the helper may never run in a committing function; 4 new controls).
Release (owner): --check-claims, backup, TLS, dry run, "go DB", apply 184, flag ON (switched on 21 Dec ~16:40Z, rolled
back to OFF at 17:35Z by the owner), push on "release", one dispatch where every gate is green with the flag ON.

## EDITOR-LIVE-E07 — CLOSED 2026-12-21 (owner: drop the manual mode; done on sec/mfa-session-bound) — the editor suite's manual --live cleanup acted as admin with an AAL1 token

`scripts/test_gap2_4b_editor.cjs --live` (manual only; CI runs EDITOR offline) archives leftover QA drafts in E-07 as the
QA admin with SQL claims and no AAL, in a COMMITTED transaction. With the team MFA flag on it is refused, so a manual
--live run cannot clean up. The AAL2 helper must not be used there (it commits). Options for the owner: archive through
the owner connection directly (the path RLS P-8 proves as `ownerArchive`, QA exam + suite tag only), or drop the manual
mode. Owner 21 Dec: drop it. Done: test_gap2_4b_editor.cjs is offline only (E-05 … E-07 removed); the audit has 0 open rows.

## ROLLBACK-CHAIN-PROBE-SAFE — priority HIGH (owner 2026-12-21; the entry itself is on feat/rbac-rb, 2026-12-20) — BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release"

Third time the probe rewrote unrelated rollback headers. 21 Dec (MFA-FACTOR-REMOVED-SESSION, local copy from the pre-178
backup, no connection loss): `rollback-chain.cjs --probe --local=54329 --write` turned PROVEN chains into "ALL-LATER (not
provable on a local copy …)" in 079 / 115 / 138 / 154 / 169 because those rollbacks cannot run on a partial copy; restored
from HEAD by hand. Add to the fix: `--write` never downgrades an existing proven chain (only the probed file's own line, or
an explicit `--only=<n>`), and the run lists every header it would change before writing.

## PRICING-CHECKOUT-LAZY (owner, 2026-12-21 — PAY-1 P1): load the pricing checkout panel lazily

PAY-1 P1 raised the /(site)/pricing/page ROUTE-JS-BUDGET cap 120.5 → 123.0 KiB (owner-approved): the Exam Pass picker,
the confirm step and the PRICE_CHANGED re-confirm ship in the page's first-load JS. Moving the static Free / Pro table
and FAQ to a server component saved only 0.2 KiB. Change: load the checkout panel (picker, confirm, pay) only when a
student chooses a plan (a separate chunk), keeping every pinned rule (consent line before Pay, the one pay() call, the
confirmed amount, PRICE_CHANGED), then lower the cap to the new measured size. Not in P1 (owner: no risky restructure
of the payment UI now; payments stay off). Revisit before payments open.

## PAY1-B6-LOCAL-AGE (owner, 2026-12-21 — PAY-1 P1): PAY1-B6-LIVE `--local` aborts with AGE_REQUIRED

Found while running the payment live gates on a local PG restore for PAY-1 P1. The stub QA student that
`scripts/live/test_pay1_b6.cjs --local` uses has no `user_profiles.adult_confirmed_at`, so its first
`fn_create_pro_order` call returns AGE_REQUIRED and the gate stops before any refund check. The copy on main does the
same (pre-existing, not caused by P1); the CI run against the project DB passes. Change: the `--local` stub sets
`adult_confirmed_at = now()` inside the rolled-back transaction, as PAY1-P1-LIVE's stub does. Pin: run `--local` on a
restore and see every B6 check run. Not in PAY-1 P1; its own small fix.

## LOCAL-RESTORE-RBAC-TABLES (owner, 2026-12-21 — PAY-1 P1): local restores cannot apply migration 179

`scripts/db/local-pg.cjs` restores a backup with the default table list plus `--tables`; it does not load the RBAC
catalogue rows that 178 seeded, so 179's preflight (it requires them) refuses on a local restore. A lane whose local
round trip needs 179 applied first cannot run it locally. Change: add the 178 catalogue tables to the restore's default
list (or a preset), then apply 179 locally and check its preflight passes. Pin: a local-pg round trip of 179 (up →
apply → rollback). Not in PAY-1 P1.

## SMOKE-REPORT-ALL (owner, 2026-12-20 — RBAC-FIX): page smokes check every page and report all failures in one run

The signed-in page smokes (SMOKE-ADMIN-PAGES and the other page lists in scripts/smoke/signed-in-smoke.cjs) stop at the
first failing page (FailFast, CI-SPEED-1: a deliberate time saver; `--all` exists for local diagnosis but CI does not
pass it). In the RBAC-FIX release that cost two live dispatches: 50631466351 stopped at
/admin/payments, so /admin/access (owner-only too) surfaced only in 50646035114. Change: every page is visited, every
failure is printed, the exit code stays non-zero if any failed; the run-quiet summary lists all failing pages. Keep the
per-page time cap and the SMOKE time budget (measure the all-pages run in CI first). Pin: an offline gate with a negative
control (two broken pages → both reported). Not in RBAC-FIX; its own lane.

## DESIGN-V2-1 — student side on Design System v2 (owner, 2026-12-19): P0 RELEASED (main + prod b1129570); P1 RELEASED 20 Dec 2026 (main + prod 95209fcf, owner-approved #127, no dispatch; named steps in DESIGN_SYSTEM.md §1.7); P2 BUILT locally (feat/design-v2-1-p2), waits for the owner's screenshot approval, then "release" (UI-only, no dispatch)

**P2 (owner 20 Dec 2026, built locally):** status colours on D5 — status TEXT #0E7A52 / #B42318 (success-700 / danger-700,
cl-result-green-text, cl-red-text), the locked colours for borders / icons / fills (#12805C on #E7F6EF, #D92912 on #FDECEA:
success / danger 600 + 50, cl-red / cl-red-tint); coral out of the wrong answers (result tiles, result list chips, the review
card) and the auth errors (alert, field error, field border, consent outline, weak-password bar, /confirm-age alert);
`green-*` aliases success (no longer teal; `emerald-*` already did); the coin on the LOCKED 5 Dec tokens (components/coins/coin.tsx
CoinIcon + CoinChip, CSS coin rules only), the three 4 Dec coin tokens retired, the expo coin glow and its gold scene glow
removed. Gates: BRAND-1 (B-01 values, B-06 no coral wrong answer, B-08 the 9 locked coin tokens + no glow), BRAND-2 C-09,
ADMIN-PALETTE-PIN P-9 (retired tokens, 236 tokens pinned), SIGNIN-REDESIGN-1 class-only re-pin. Left coral (not wrong
answers, owner to decide): the result delta chip when the score fell, the weak-topic accuracy bar, the "too slow" pace chip;
the landing / expo / sign-in carousel illustrations of a wrong answer.
**RESET-ONLY-MARKER (OPEN, MEDIUM — owner 26 Dec 2026, after AUTH-FRAME-1):** /auth/update-password today requires A
session. Make it require a RECOVERY session: a 6-digit recovery code's session carries amr "otp" (GoTrue verifyPost passes
models.OTP for every type), the same as a sign-up code, so the token cannot tell them apart. Build a short-lived server marker
(httpOnly, signed, bound to the user id, minutes not hours) set by the recovery-code action (otp-actions.ts) AND the recovery
branch of /auth/confirm (link path), required by the update-password page and its action, cleared after the update. Negative
controls: no marker → refused; a sign-up code session → refused; a marker for another user → refused; an expired marker →
refused. Auth change: S-5 re-pin + one live dispatch.

**AUTH-SCRIPT-LOADER (OPEN, LOW — owner 26 Dec 2026):** /auth/login, /auth/signup and /auth/forgot-password stay at
120.9 / 121.7 / 117.1 KiB (caps kept as measured). The rest of their weight is next/script (3.0 KB gzipped, chunk with
data-nscript), used only by components/auth/turnstile-widget.tsx and google-signin-button.tsx (and the delete-confirm form).
A small own script loader (same CSP nonce, same load order and onLoad / error paths) would bring all three under the pre-P2
119.0 / 119.5 / 115.0 KiB. Security pieces: owner OK first; AUTH-HARDEN-1-CAPTCHA (C-05: no next/dynamic) and S-5 apply.

**ROUTE-CAPS-SETTINGS (OPEN — owner 26 Dec 2026):** after SIGNED-IN-DEVICES lands, run route-js-budget --write on a fresh
fixed-key build to cap the 8 uncapped settings routes (/(site)/@modal/(.)settings/[section], /(site)/@modal/(.)settings,
/(site)/settings/[[...section]], /(site)/settings/account/delete, /(site)/settings/account/delete/confirm,
/(site)/account/restore, /(site)/account/deleted, /(site)/profile) and drop the stale /(site)/settings/profile cap. AUTH-UI-SPLIT
left them alone on purpose (another lane is changing them).

**AUTH-FRAME-1 + AUTH-UI-SPLIT + NIGHTLY-MFA-TRUE (BUILT 26 Dec 2026, local branch feat/auth-ui-split; waits for the owner's "release", queue: after the CI-COST-1 Z-1 fix dispatch is green; one live dispatch with admin_mfa=true after the push):**
- AUTH-FRAME-1 (owner bug prod 2c15077, item 0): the frame is chosen by the ROUTE GROUP — app/(auth) (THE auth frame) and
  app/(exam) (only <main data-exam-focus>); AppShell has no auth-page / exam-focus branch. Gate AUTH-FRAME-1 (6 checks, 24
  controls, --dom fixture proof: 16 landings × phone + desktop PASS; the old layout fails with 89 frame faults).
- Reset code (owner OK 26 Dec): a verified recovery code redirects server-side to /auth/update-password; the page needs a
  session (else /auth/login?m=link-expired). EMAIL-OTP E-2 / E-6 with negative controls.
- AUTH-UI-SPLIT: components/auth/auth-ui-base.tsx (plain); /confirm-age 107.1 KiB, /auth/update-password 112.6 KiB; 7 caps
  lowered (existing routes only). Sign-in / sign-up / forgot still 120.9 / 121.7 / 117.1 KiB.
- NIGHTLY-MFA-TRUE: scheduled runs admin_mfa=true (prod ADMIN_MFA_REQUIRED=true). The first nightly after it must be green
  with true, else stop.
- Owner 26 Dec 2026: S-5 re-pinned by name (otp-actions.ts, update-password page + form, signup page, password-field.tsx,
  code-screen.tsx); "requires a session" accepted for now → RESET-ONLY-MARKER; sign-in / sign-up / forgot caps kept as
  measured → AUTH-SCRIPT-LOADER; settings caps → ROUTE-CAPS-SETTINGS. Note: the exam console route is 37 B under its cap.

**AUTH-UI-SPLIT (OPEN, priority HIGH — owner 24 Dec 2026: scheduled right after EMAIL-OTP and before any other auth-page feature; goal: /auth/login, /auth/signup, /auth/forgot-password caps below their pre-P2 values 119.0 / 119.5 / 115.0 KiB — caps now 121.0 / 121.7 / 117.1 KiB after FORM-VALIDATION-STYLE + AUTH-SIGNED-IN-REDIRECT; was MEDIUM, owner 23 Dec 2026; owner 20 Dec 2026, follows DESIGN-V2-1 P2):** components/auth/auth-ui.tsx is "use client", so
every page that imports it ships all of its client code. /confirm-age (a server page) and the set-new-password form use only
AuthHeading, PRIMARY_BUTTON_CLASS and FIELD_CLASS from it. Move those three into a plain (non-client) module that auth-ui
re-exports; re-point the gates that read them in auth-ui (UX-IMP-1 I-1, AUTH-UX-1, BRAND-2, ADMIN-MFA-UX-1). Done = /confirm-age
and /auth/update-password back under their pre-P2 caps (108.0 / 113.0 KiB), then LOWER those caps in
scripts/ci/route-js-budget.json (route-js-budget --write); sign-in / sign-up / forgot lowered too if they come back under.
P2 raised 5 caps by one 0.5 KiB step ("P2 form-error feature cost; ~9 KiB of waste removed first").
**Owner 23 Dec 2026 (after AUTH-HARDEN-1-CAPTCHA):** goal = LOWER the /auth/login, /auth/signup and /auth/forgot-password caps
BELOW their pre-P2 values (119.0 / 119.5 / 115.0 KiB). Today: 120.5 / 121.1 / 116.6 KiB (measured 123,214 / 123,971 / 119,317 B on
the fixed-key build at 597af2b8). AUTH-HARDEN-1-CAPTCHA already moved the Turnstile pieces (slot, tick line, card, Cloudflare
line) to components/auth/security-check.tsx; lazy-loading the card was measured and REJECTED (next/dynamic runtime +0.8 KiB >
the card 0.24 KiB) — gate AUTH-HARDEN-1-CAPTCHA C-05 pins "no next/dynamic in the security pieces".

**P2 APPROVED (owner 20 Dec 2026). Coral decisions:** coral STAYS on the score-went-down chip, the weak-topic bars and
the "too slow" chip (room to improve, #125); the wrong answer in the landing / expo / sign-in carousel pictures moved to
the locked red (BRAND-1 B-06 pins it); the unused `cl-result-coral-surface` token retired. Release: ONE live dispatch
(auth markup changed).
**P2 form errors (owner 20 Dec 2026, option B, DESIGN_SYSTEM.md §8.5):** no alert box — one shared
`components/forms/form-error.tsx` (FieldError: locked red field border + one line under the field; FormError: one quiet
line above the button; the fix as a real link; role="alert", aria-describedby). Applied in P2 to sign-in (the credentials
error under the password field), sign-up, forgot password, set new password and the Google button; gate
DESIGN-V2-FORM-ERRORS. **P4 moves every other form** (settings, profile, onboarding, /confirm-age, support …); the admin MFA
panel keeps the old box until ADMIN-PALETTE-V3.

**Done in P0 (no visible change, released 19 Dec, b1129570):** gate DESIGN-V2-LEDGER (§10 drift ledger as a ratchet, student + admin, baseline
`docs/reports/ux/DESIGN_V2_LEDGER.json`), ROUTE-JS-BUDGET in server-checks (`scripts/ci/route-js-budget.json`, caps =
today, only down), motion tokens `--dur-micro/enter/sheet/story` + `--ease-out` and the nine 5 Dec coin tokens (both
unused yet), the 7 dead `animate-in` groups removed, one global reduced-motion guard.

**P1 (built locally, not pushed; plan approved 19 Dec):** the blue / neutral / accent scales and the semantic layer on
palette v3 (buttons / fills #475BFF via bg-brand, links / text #3A4BEB, info text ocean #0471AC, decoration soft blue
#8C98FF, the hero and brand gradients = the v3 blue band with white text); the admin pinned to palette B by the generated
`app/(site)/admin/admin-palette-pin.css` (173 tokens; gate ADMIN-PALETTE-PIN; the 3 student previews inside the admin on
v3); BRAND-1 B-05 checks the auth e-mails against the frozen palette-B copy `scripts/design/palette-b-snapshot.json` until
EMAIL-PALETTE-V3. Open: before / after screenshots (4 student screens, phone + desktop) + the admin zero-pixel proof;
after approval the computed steps become named tokens in the docs repo's DESIGN_SYSTEM.md.

**Next, in order (each UI-only, no live dispatch; visible ones need the owner's mockup / screenshots first, #127):**
P1 palette remap, student side only, admin pinned (approval = local before/after screenshots, phone + desktop: dashboard,
practice, Learn, Mistakes + one admin page unchanged); P2 status colours (text #0E7A52 / #B42318, locked D5 colours for
borders / icons / fills, coral out of wrong answers and auth errors, `green-*` → teal alias fixed) + coin on the 5 Dec
tokens, expo glow removed; P3 shared primitives (Button 48 px, legacy Button / Card / Badge on tokens); P4a–f pages per
area; P5 exam engine (light live player, nothing pulses, instant option select, static "Saving", palette cells 48 px with
tighter gaps — both options in the mockup if a column is lost at 360 px).

**ONBOARD-1 files in P4 (owner, 19 Dec — re-recorded at be832367, "ONBOARD-1 shipped before the ratchet existed"):** the 5
ONBOARD-1 files (`app/(site)/onboarding/onboarding-wizard.tsx`, `components/onboarding/start-view.tsx`,
`components/onboarding/pick-exam-card.tsx`, the onboarding fixture; `onboarding-card.tsx` deleted) move to v2 tokens in P4
and must bring the student ledger back down by what they added: M1 +3, M2 +31, M4 +27, M5 +2, M11 +1. Route caps raised
with them: `/settings/profile` 117.5 → 118.0 KiB, root CSS 39.5 → 40.0 KiB; new cap `/onboarding/start` 105.0 KiB.

## REC-1 (owner, 2026-12-20 — DASHBOARD-READS-FIX): bring back "Topic Mastery" and "Daily Recommended Tasks" on the dashboard

DASHBOARD-READS-FIX removed both cards and their reads: each select named columns that do not exist (42703), so production
always showed the empty state. On 20 Dec 2026 `user_topic_mastery` and `daily_study_recommendations` held 0 rows and
nothing wrote them (`fn_generate_daily_recommendations` is the GAP2-2b stub; no mastery writer outside a live test
fixture). The readiness read (`user_exam_readiness`, 0 rows, never rendered) was dropped too.

**Owner condition:** a writer exists first (a mastery engine, a recommendations generator), then the cards come back on
the live columns — mastery: `canonical_topic_id` / `mastery_score`, with the hidden-topic-name fill of SECURITY-HARDENING
167 (`fillHiddenTopics`); recommendations: `action_type` / `reason_text_snapshot` / `priority_rank` / `status` /
`completed_at`. Gate TYPES1-B2 B2-4 fails if either read comes back; REC-1 updates that pin in the same change. Visible change →
owner screenshots first (#127).

## ROUTE-BUDGET-STABLE-KEY (owner, 2026-12-20 — DESIGN-V2-1): route JS sizes must be deterministic

**Why:** Next salts every server-action ID with a random per-build key (`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` unset →
`generateEncryptionKeyBase64`) and the file path, so the gzip size of a route's first-load JS moves by ± tens of bytes
from build to build with no code change. Found in WORKER-SIZE-TRIM (rebase onto dc3cfa4d): `/(site)/mock-tests/[id]/result`
measured 144,348–144,430 B over six local builds against its 144,384 B cap; built at the same path with one fixed key,
main and the lane were byte-identical on 93/93 routes. The owner raised that cap 141.0 → 141.5 KiB (20 Dec) as the stopgap.
**Do:** give the ci-gates server-checks job one fixed THROWAWAY key (CI builds only — never a production value; the deploy
keeps its own), so ROUTE-JS-BUDGET measures the same bytes on every run; re-record the caps from that build, then lower
`/(site)/mock-tests/[id]/result/page` back to 141.0 KiB (caps only go down). UI-only, no live dispatch.
**BUILT 21 Dec 2026 (local branch `ci/route-budget-stable-key`, waits for the owner's "release"; push run only):**
- `server-checks` job env: `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` = a public test value (base64 of a "CI-ONLY-NOT-A-SECRET"
  text, `scripts/ci/ci-server-action-key.cjs`); step STABLE-KEY-BUILD proves the measured build used it, before
  ROUTE-JS-BUDGET. `cloudflare-deploy.yml` gets a blocking guard after the build, before any upload: the production
  build's key is its own (not the CI key; value never printed). Offline gate ROUTE-BUDGET-STABLE-KEY (K-1..K-7, 9 workflow
  + 7 build negative controls). `scripts/ci/server-checks-local.cjs` = the job, locally, in one command.
- **Measured (Next 15.5.23, laptop):** same folder, fixed key, two builds → 0/93 routes differ (0 B); same folder, random key → 91/93 routes
  differ, max 74 B; two folders (E: worktree vs a C: copy), fixed key → 62/93 differ, max 29 B. The path effect is not the
  key: webpack's module / chunk ids and the action ids hash the absolute path. CI always builds at the same runner path,
  so the fixed key makes CI stable; laptop numbers stay within a few tens of bytes of CI's.
- **Caps:** `/result` NOT lowered — with the fixed key it measures 144,460 / 144,451 B, above 141.0 KiB (144,384 B). No
  other cap was raised for noise. **Risk to watch:** a fixed key turns "fails sometimes" into "passes always or fails
  always": laptop headroom is 22 B (`/confirm-age`), 28 B (`/current-affairs/[slug]`), 43–72 B (`/mistakes/drill`); if the
  push run's ROUTE-JS-BUDGET fails on one of these, CI's own bytes are over that cap and the cap is the owner's call.
- **Owner 21 Dec: APPROVED** — release in queue order (after DASHBOARD → R-M → R-B → DESIGN P2), push run only, no live
  dispatch; before the push: rebase on newest main, delete `.next`, offline list N/N. **Pre-approved for this push only:**
  ROUTE-JS-BUDGET failing solely on `/confirm-age`, `/current-affairs/[slug]` or `/mistakes/drill`, each by under 100 B →
  raise that cap by 0.1 KiB, note the reason in `route-js-budget.json`, re-run, report. Any other route, a larger gap or
  any other gate failure → stop and ask. A failure now prints `failing [<route>]` and a `DIAG … over=<B> size=<B> cap=<B>`
  line in the public push-run log, so the route and the bytes are readable there.

## ROUTE-BUDGET-PATH-NOISE (owner, 2026-12-21): laptop route sizes are indicative only (~30 B across folders)

**Why:** ROUTE-BUDGET-STABLE-KEY measured two builds of the same commit with the same fixed key in two folders (E:
worktree vs a C: copy): 62/93 routes differ, max 29 B. Next 15.5 hashes the ABSOLUTE source path into the server-action
ids, and webpack's deterministic module / chunk ids also change with the folder (e.g. `main-app` module 19333 vs 13986), so
a laptop build never has CI's exact bytes (the runner path is fixed, so CI itself is stable).
**Until fixed:** local ROUTE-JS-BUDGET numbers are indicative only; a route within ~30 B of its cap locally may pass or
fail in CI, and CI's number decides. **Possible fix (not started):** build the measuring copy at one canonical path (as
cloudflare-deploy.yml does with `$HOME/w`), or measure with path-independent ids; Windows vs Linux paths still differ.

## ADMIN-PALETTE-V3 (owner, 2026-12-19 — not in DESIGN-V2-1): the admin moves to palette v3 as its own lane

DESIGN-V2-1 keeps the admin pinned to its current look (514 palette-B + 2,971 legacy palette classes, the navy
`.studio-sidebar`). This lane moves it to v3 afterwards, with its own mockup and approval.

## EMAIL-PALETTE-V3 (owner, 2026-12-19 — not in DESIGN-V2-1; renamed from AUTH-EMAIL-PALETTE-V3, payment e-mails added): auth + payment e-mails still carry palette B

`scripts/email/build-auth-templates.cjs` (auth) and `lib/email/pro-templates.ts` (payment / Pro e-mails) hard-code the
BRAND-3 colours (`#1d4ed8`, navy `#0b1b4d`, canvas `#f7f8fc`). The auth templates live in the Supabase auth config, so
the change is not UI-only: its own lane, with the auth runbook. BRAND-1 B-05 checks the auth e-mails against the frozen
palette-B copy (`scripts/design/palette-b-snapshot.json`) until this lane ships; this lane moves B-05 back to the live
tokens.

## MOCK-RULES-1 — Phase 1 built (server-only, 19 Dec 2026); Phase 2+ wait (owner: one DB lane at a time, RBAC-FIX may go first)

**Phase 1 (lane, no migration):** timer counts from the page anchor (gate time no longer added); submit drains every
answer first (manual submit with unsent answers is not sent; auto-submit retries); per-question time capped by the server
clock and the attempt total is server time only; ranking = first submitted attempt, shared `isTestAccount` + team
excluded, order net marks → fewer wrong → server time → earlier submission (`lib/assessment/ranking.ts`, gate
MOCK-RULES1-P1); submit route returns fixed codes; the result page no longer writes rewards (submit does); plain-text
"Practice attempt, unranked" note on a later attempt (#127 screenshots with the release request).

**Left for a DB phase:** the ranking still finds test / team accounts with the paged `auth.admin.listUsers` read (≤ 20
pages, fails closed). No public table holds e-mail or role, so removing it needs a migration — e.g. a service-role
SECURITY DEFINER function that returns the excluded ids among a given set (+1 on the SECDEF allow-list and pins).

**Phase plan (Step 0, 19 Dec):** 2 attempt rules (abandoned attempt blocks a restart; "sectional" ≠ daily — trigger,
migration) → 3 sectional timing → 4 shuffle → 5 Pro-only unranked re-attempts + Free/Pro result split → 6 rank display
stages → 7 blueprint engine → 8 daily cycle → 9 fair play → 10 Courage All India Mock → 11 Global Rank / Rating.
**Blueprint rounding (owner, 19 Dec):** largest remainder so each section totals exactly; ties go to Medium
(7.5 / 11.25 / 6.25 → 7 / 12 / 6).
**Phase 2 Step 0 (27 Dec 2026, read-only; OPEN):** `docs/ops/MOCK_RULES_2_STEP0.md`. Findings:
- no server-side Free usage limits exist, and every check is open while the paywall switch is off;
- re-attempts are inverted (Pro cannot re-attempt a full mock; Free re-takes any daily or sectional mock every day);
- the builder is oldest-first, with no blueprint, mix, freshness or shortfall log, and each daily paper repeats weekly;
- rank has no snapshot or midnight final.

Proposed: 2a Free/Pro limits (the launch condition, no builder change) → 2b rank final + weekly / All India + 3rd-switch
auto-submit → 2d blueprint (after PASSAGE-GROUPS P2, 192, which owns `fn_mock_build` first) → 2c Global Rank + Rating +
leaderboards. 13 owner questions in §8.

**Owner, 27 Dec:**
- Free limits get their own switch `FREE_LIMITS_ENABLED`, default OFF, flipped with payments go-live, never tied to the
  paywall switch; CI tests both states.
- #105 doc = `product/MOCK_RULES_FREE_PRO.md` (private docs repository).
- Builder ownership accepted: PASSAGE-GROUPS P2 owns it; 2d waits for 192 on main.
- 2a scoped.

Report §8 now answers the 13 questions from the doc. §8.1 leaves R1–R12 for the owner, each with a recommendation.
§10 is the 2a proposal: one migration, `fn_mock_attempt_decision`, `test_attempts.is_practice`, `topic_test_starts`,
the drill window 20, mockup first. **Waits for the owner's OK; no code.**

**Owner, 27 Dec (second message): 2a APPROVED with two changes.**
1. No name-based logic: the new `mock_templates.mock_kind` + `daily_weekday`, backfilled by explicit template id from a
   list the owner checks in the 2a report.
2. The `free_limits_enabled` toggle is owner-only (`pricing.manage` on page + action, `fn_is_owner()` in the DB
   function, audit row on every change).

R1–R12 as recommended. Go-live step added to PAYMENTS-GO-LIVE. **Next: the architect's 2a mockup (5 screens) and the
owner's approval before any code.**

**Name-based logic left for later (not 2a):** `fn_mock_in_full_series` (163) uses slugs for the builder's no-reuse
scope. That is builder code, so 2d moves it to `mock_kind` after PASSAGE-GROUPS P2.

## WORKER-SIZE-TRIM (owner, 2026-12-19): ≥ 1,500 KiB of worker headroom, no behaviour change — A + R + B1 BUILT (local), rebased on dc3cfa4d, waits release

**Step 0 (main 25464ab5, CI 21,360 KiB):** 4,284 KiB of the worker were inlined Next manifests; 3,807 KiB of that were
375 near-identical client-reference objects built from only 1,166 distinct entries (178 KiB). Other big items: Next's
per-route entry code (~14 KiB × 224 routes), next/og 1,969 KiB (per-exam share card only), katex 542 KiB (two layer copies),
@supabase/* ~660 KiB (three copies), admin-only code 5,275 KiB. Gzip of the whole worker ≈ 4.8 MiB.
**A MANIFEST-SHARE (built):** the pinned S1 patch (scripts/ci/opennext-route-manifests.cjs, adapter 1.20.20 + SHA-256 of
the pristine and patched file) builds the factored objects from one shared entry table (scripts/ci/opennext-manifest-
share.cjs), lazily on first use — never at module init. Local build: WORKER-SIZE 21,273 → **17,630 KiB**; manifests
4,403 → 747 KiB; 224/224 manifests deep-equal; first use 6.8 ms (budget 50 ms). **R WORKER-SIZE-RATCHET:** per-bucket
pins (scripts/ci/worker-size-ratchet.json), blocking in the deploy and in CI. **WORKER-PROBE:** a new ci-gates job builds
the worker on the blackhole and compares 49 signed-out pages (status, redirect, type, landmarks, JS/CSS sets) with
`next start` of the same build; the deploy waits for it. Gate WORKER-SIZE-TRIM (offline) + DEPLOY-GATE-1 G-2/G-8/G-18.
**B1 KATEX-ONE-COPY (built, own commit):** `serverExternalPackages: ["katex"]` — webpack's two layer copies leave
server-chunks; OpenNext bundles katex once. Local WORKER-SIZE 17,630 → **17,348 KiB**. Gates: KATEX-ONE-COPY (offline; CJS
and ESM builds render 42 samples identically, options unchanged) and WORKER-PROBE's bundle check (exactly one KaTeX copy,
no run-time require("katex")) — no signed-out page renders a formula on the blackhole, so the page probe cannot see it.
Owner check after deploy: one lesson with a formula renders (data-katex) on production.
**Release (owner):** push → deploy → smoke → ONE live dispatch (A touches every route). Report the deploy's WORKER-SIZE and
STARTUP-CF lines. **Parked (owner):** C next/og worker, B2 Supabase once, D admin split, L2 route retirement.

## LIVE-TEST-IMAGE-COLUMNS (BULK-IMPORT-IMAGES, 2026-12-16 — owner: not in that lane): live tests and battles show no images

**What:** both features are switched off, so no student is affected today.
- Live tests: `services/live-test-runner.service.ts:213,219` selects `image_url` from `question_versions` and
  `question_options`. Those columns do not exist; the real ones are `question_image_url` and `option_image_url`.
- Battles: `fn_get_active_battle_round` (SQL) returns the wording and the option texts only.

**The task, before either feature is switched on:** read the real columns, send `questionImageUrl` / `imageUrl` to the
shared exam components (they already show them through `QuestionImage`), and extend the gate BULK-IMPORT-IMAGES I-09 to
both screens. The battle change needs a migration. No answer data may be added to either payload.

## SMOKE-GOOGLE-CONFIG-1 — DONE on the lane, closes with its release (owner, 2026-12-15): GOOGLE-CONFIG flaked twice; image check blocking

**Absorbs SMOKE-GOOGLE-CONFIG-DETAIL** (logged after the ADMIN-UX-15 release, 2026-12-14, on the unpushed local branch
docs/smoke-google-config-detail): the staged-version smoke of deploy run 49297772505 (c868fc87, attempt 1) failed only
`GOOGLE-CONFIG` and the deploy rolled back to b4622f3. The CI log showed the check name only — the status / object /
null counts stayed in the quiet log, which the deploy does not keep — so nobody could tell whether the staged version
served `"google": null`, no config object, or a non-200 page. The owner-approved rerun (attempt 2, no code change)
passed (staged 54/54, post-promotion 52/52). The note asked for one failure line with the status and the counts, never
the client id or any value, kept in the CI output, plus a negative control.

**Second failure:** deploy run 49496216534 attempt 1 (1fed06c) — GOOGLE-CONFIG the only failing check of the
POST-PROMOTION smoke (promoted 08:34:49, wait passed 08:35:53, failed 08:36:21 UTC) → auto-rollback to 68cbba3a;
attempt 2 passed both smokes. Rule: a check that flakes twice gets a root-cause fix, not reruns.

**Step 0 (read-only):**
- The config path is deterministic for an anonymous request: env read per request (populated once per isolate before
  the middleware runs), nonce minted by the middleware and forwarded, page `force-dynamic`, `private, no-store`.
- Anonymous probe of production `/auth/login`: 60/60 → 200, config present (1 object, 0 null), nonce cookie set,
  no CDN cache status, all on 1fed06c.
- **Cause (leading, reproduced offline):** the check ran a regex over the raw HTML. Next.js 15 inlines the RSC payload
  as one `self.__next_f.push([1,"…"])` script per Flight chunk (next/dist/server/app-render/use-flight-response.js),
  and React cuts chunks at 2048-byte buffer edges mid-row (react-server-dom-webpack server, writeChunkAndReturn). The
  browser joins them before parsing (next/dist/client/app-index.js), so students always had the config; a cut inside
  `"google":{` made the smoke see objects 0 · null 0 (8 of 216 cut points in the synthetic repro, ≈ 0.4 % per response).
  Both failures were the same single check of ~55, which argues against a random 5xx.

**Fix (owner-approved plan, 2026-12-15):**
- `scripts/smoke/_google-config.cjs` counts the config in the **joined** Flight stream (types 1 + 3, decoded once).
  Strictness unchanged: 200, ≥ 1 non-null config, 0 null; an undecodable chunk or no Flight data fails closed. No retry.
- On any GOOGLE-CONFIG failure the smoke prints ONE R6-DIAG-1 line, echoed by run-quiet in the CI log:
  `DIAG GOOGLE-CONFIG phase=… status=… version=<7 hex> cache=<token> objects=… nulls=… raw=<o>/<n> segments=<n>/<bad>` —
  never the client id, nonce hash or any header text. **Reading it:** raw 0/0 with joined 1/0 = a chunk cut (this
  cause); a joined null or a non-200 = a real failure → stop and report (it would be a production bug).
- **Image check blocking again** (owner decision; /api/health/image is 200 on staged and production since
  CF-IMAGES-HEALTH): `--image-health-advisory` removed from both deploy smokes and refused by the smoke (FAIL + exit 1);
  the two warning-only image-health steps and `scripts/smoke/image-health.cjs` deleted. A 503 on the staged version
  stops the promotion; a 503 after it rolls back.
- Gates: new offline gate SMOKE-GOOGLE-CONFIG-1 (`scripts/test_smoke_google_config1.cjs`, S-1..S-5, 23 negative
  controls); DEPLOY-GATE-1 G-12 inverted (+ controls for the flag, the advisory steps and the script coming back);
  OPS-LEAN-1-CI L-6 control re-anchored; CI-SPEED-1 pin +1 offline gate. CI/smoke only: no live dispatch.

**Open after the release:** none planned. If the owner's Cloudflare log check (Workers Logs / Security Events for
`/auth/login` at 2026-12-14 13:46–13:47 and 2026-12-15 08:36:00–08:36:21 UTC) shows a non-200 or a challenge, re-plan.

## STUDIODRAWER-RANDOM-ID (ADMIN-UX-13 release, 2026-12-14 — owner): the shared drawer's title id differs on server and client

**What:** `components/admin/studio/studio-drawer.tsx:13` makes the title id with
`useRef` + `Math.random()`, so the server HTML and the browser get different `aria-labelledby` /
`id` values. React logs a hydration mismatch on every admin page that renders a drawer (seen on the ADMIN-UX-13
fixture: Students, Library Pro, Reports & support), and the Next dev overlay shows "1 Issue". Labels still match on the
client, so screen readers are not affected after hydration. **The task:** use React's `useId()` for the title id (no
visual change); add a gate rule that the drawer has no `Math.random`. Pre-dates ADMIN-UX-13 (ADMIN-UX-5, b8c78a54);
left out of that lane because the drawer is a shared component.

## MOCK-BULK-IMPORT-CLEANUP (ADMIN-UX-12, 2026-12-14 — owner: "not needed"): retire the mock-test bulk import code

ADMIN-UX-12 hid the "Bulk import" entry point on Admin › Tests › Mock tests (owner design #148) and removed the
"Bulk import" link from each Patterns row (the question importer stays reachable from Questions › Add questions › Bulk import). The
code was NOT deleted. What is left for a cleanup lane (no other caller opens the mock-test import):

- `components/admin/bulk-import-modal.tsx` — the modal; its `mock_tests` option (`<option value="mock_tests">`). The modal
  itself STAYS: Admin › Institutes opens it (`defaultEntity="institutes"`). Remove only the mock option.
- `lib/admin/bulk-importer.ts` — `BulkImportEngine.processImport`, the `case "mock_tests":` branch (finds / creates a
  full-length template, inserts draft mocks by slug or updates title + duration; never publishes).
- `app/(site)/admin/actions.ts` — `executeBulkImportAction` (shared with the other entities; keep it, drop the
  `mock_tests` entity from what it accepts). NOTE: `actions.ts` is hash-pinned by ADMIN-UX-5 P-04 — re-pin in the same change.
- Gates that mention the mock import: `scripts/test_gap2_2b_retirement.cjs` (modal options), `scripts/test_mock_safety.cjs`
  (the importer never publishes / never types totals) — update with the cleanup.

Owner condition: a later small lane, after ADMIN-UX-12 is released.

## LEGACY-SCRIPTS-STALE (ADMIN-UX-10, 2026-12-14 — owner: note only, no change): two old test scripts fail and are in no CI list

**What:** `scripts/test_types1_b6.cjs` passes 3/5 (its admin billing shape asserts no longer match the code) and
`scripts/test_phase3a_academic_taxonomy.cjs` crashes while loading (it requires the old descriptive module). Neither is
in `.github/workflows/ci-gates.yml` or any other workflow, and neither touches the Master tree change (found by a
repo-wide grep for taxonomy gates during ADMIN-UX-10).
**The task (no action yet):** the owner decides per script: retire it, or bring it up to date and add it to the offline list.

## ADMIN-EXAMS-SILENT-FAIL (STABILITY-1, 2026-12-14 — owner): /admin/exams hides two failed reads

**What:** `app/(site)/admin/exams/page.tsx` loads three things at once. The exams read already has an error state
(`loadAdminExamsList().catch(() => null)` → "The exams could not be loaded. Reload the page to try again.",
`data-exams-error`). The other two fall back **silently** to empty lists: `ExamOnboardingService.getConductingOrgs()
.catch(() => [])` (the bodies list / logo controls) and `listCategoryOptions().catch(() => [])` (the category picker). A
failed read then looks like "no bodies" / "no categories". **The task:** give those two reads a visible error state like
the exams list (no behaviour change when the reads succeed). Found while fixing LOGO-UX1-E2E-FLAKE (STABILITY-1).

## ADMIN-EXAMS-NPLUS1 (STABILITY-1, 2026-12-14 — owner): one question-count query per exam on /admin/exams

**What:** `lib/admin/exams-list.ts` (`questions()`) runs `select("id", { count: "exact", head: true })` once per exam
inside `Promise.all`, so the page's database work grows with the number of exams and is slowest under CI load. **The
task:** one grouped count (a view or RPC returning `exam_id, count` of PUBLISHED questions), same numbers on the page;
SEC1C-LIVE's inline-builder rule applies. Found while fixing LOGO-UX1-E2E-FLAKE (STABILITY-1).

## STARTUP-L2-RETIRE-ROUTES (STABILITY-1, 2026-12-14 — owner: not now): retire route trees nobody uses

**Why:** worker startup CPU grows with the script's size (STABILITY-1: ~15–20 ms per MiB of code compiled at
startup). Route groups that are dormant still ship in the worker, e.g. `/battles`, `/community`, `/institutes`,
`/flashcards`, `/descriptive`, `/live-tests` and their `/api/*` (each 0.1–0.4 MiB in the Step 0 bundle breakdown).
**The task (product decision first):** the owner lists which of them are retired; each removed tree lowers the
WORKER-SIZE number. No route is removed without that list.

## STARTUP-L3-ADAPTER-1-21 (STABILITY-1, 2026-12-14 — owner: not now): @opennextjs/cloudflare 1.20.20 → 1.21.0

**Why:** 1.21.0 is the next adapter release; it may change how manifests are inlined. STABILITY-1 S1
(`scripts/ci/opennext-route-manifests.cjs`) is **pinned to 1.20.20** and fails the deploy on any other version, so an
upgrade must re-check S1 (is the route-manifest factoring upstream now? drop the patch if so), re-run
`--verify` (every manifest deep-equal) and compare WORKER-SIZE before / after. Dependency upgrade → owner approval.

## QA-STUDENT-SHARED (ADMIN-UX-6 release, 2026-12-13 — owner): live gates share the QA student across parallel shards

Live dispatch 49100136062 (b74ee06d): CA5-COURSES-LIVE C-2 and PUBLISH-CONFIRM-LIVE Z (db shard) failed on a QA-student
progress row that LESSON-PERF-B3-LIVE (dbfree shard, in parallel) wrote at 10:55:12 (L-2 opens the QA lesson signed in;
master-lesson-page records READING → user_lesson_progress + lesson_reading_sessions + one ARTICLE_VIEWED event). In every
earlier run the live-journeys cleanup (cleanup-student.cjs: CLEANUP-2 / CLEANUP-FINAL) happened to delete it before CA5
ran; this time journeys died at E2E-FIXTURE-CREATE (10:50) and its CLEANUP-FINAL ran before the write. Fixed for
LESSON-PERF-B3 (QA-STUDENT-CLEAN: refuses to start on a pre-existing row, deletes its own rows in `finally`, L-4 asserts 0
left) and moved into the db shard; C-2 / Z now print the leftover document prefixes. The hidden dependency remains for the others. QA-student progress
writers / counters by shard (CI-SPEED-1 did not change these placements; db, dbfree, security, pages and live-journeys run in
parallel, dbtail after db + journeys):
- LESSON-PERF-B3-LIVE — writes through the lesson page; now cleans up after itself AND moved from dbfree to the db shard
  (CI-SPEED-1 C-19 shard isolation flagged it once its writes were explicit), serialized with CA5 / PUBLISH-CONFIRM
- db (sequential within the shard): CA5-COURSES-LIVE (writes, counts ALL own rows in C-2), CA7-LIVE (writes),
  PUBLISH-IMPACT-LIVE (writes), PUBLISH-CONFIRM-LIVE (writes, counts ALL QA-student rows in Z)
- dbtail: COURSE-UX-1-LIVE (writes and deletes, scoped to its own document)
- live-journeys: CLEANUP-1 / CLEANUP-2 / CLEANUP-FINAL (delete ALL of the QA student's rows)
**To close:** every live gate that writes QA-student rows deletes exactly its own in `finally` (or runs in a rolled-back
transaction), and a gate cannot depend on another job's cleanup; or each parallel shard gets its own QA student. Keep C-2
/ Z counting all rows (that is what caught this).

## E2E-CREATE-DIAG (ADMIN-UX-6 release, 2026-12-13 — owner): E2E-FIXTURE-CREATE's rollback reason is not in the CI log

Live dispatch 49100136062: `E2E-FIXTURE-CREATE FAIL … failing [E2E-FIXTURE-CREATE]` at 10:50:02, nothing else — run-quiet
withholds the `FAIL E2E-FIXTURE-CREATE rolled back — <reason>` line and no artifact is kept. Read-only afterwards: 0
qa-fixture-run-* mocks / templates, 0 QA-student attempts (the one transaction rolled back; nothing partial). The journeys
then did not run and their cleanup ran too early (QA-STUDENT-SHARED). **To close:** print the create rollback reason as a
DIAG line through run-quiet (sanitized: refusal kind / SQLSTATE / table name only, never values), with a negative control
that a forced refusal shows its reason; then classify the next occurrence.

## SEC1C-INLINE-BUILDER (ADMIN-UX-5 release, 2026-12-13 — owner): query builders built inline inside Promise.all

Live dispatch 49039910776 (c1473d8f): SEC1C-LIVE crashed (`CRASH:TypeError@lib/admin/exam-picker-list.ts`). In
`Promise.all([pageAll(…), c.from(…).select(…)])` the second builder threw synchronously, so the already-started pageAll
rejection was never handled and Node exited. ADMIN-UX-5 fixed loadPickerMeta (both reads start as promises inside one try,
every failure logged server-side) and SEC1C now records unhandled rejections in Parts 1–3 (R-01, event loop drained after
every page). The owner counts **13 other** inline builders with the same shape; a heuristic scan (a Promise.all that holds a
pageAll / readAllRows next to a bare `x.from(…)` builder) lists these 22 candidate blocks to review:
lib/admin/exams-list.ts:119, :123 · lib/syllabus/version-counts.ts:80 · services/admin.service.ts:297, :408, :433, :512,
:770, :1379 · services/canonical-curriculum-blueprint.service.ts:104, :186 · services/curriculum-coverage.service.ts:189 ·
services/exam-knowledge/exam-knowledge-importer.service.ts:144 · services/learning/coverage-sections.service.ts:36 ·
services/learning/exam-topic.service.ts:41, :94 · services/syllabus/exam-intake.service.ts:211, :231, :247, :395, :555 ·
services/syllabus/map-intake.service.ts:115. Real Supabase builders do not throw synchronously, so production is not
affected today; the risk is a crash (not a wrong answer) when a builder does throw. **To close:** each block starts every
read as a promise (or the builders move out of the array), with one offline check that a throwing client leaves 0
unhandled rejections (negative control on one block).

## CATEGORY-HUB-CACHE (ADMIN-UX-5 release, 2026-12-13 — owner): production category hubs are not cached

`curl -I https://couragelibrary.in/exams/ssc` (anonymous, 2026-12-13, c1473d8): `200`, `Cache-Control: private,
no-cache, no-store, max-age=0, must-revalidate`. The middleware rewrite to the cached category route (s-maxage) is meant to
serve /exams/<category>; on production the hub goes out uncached. CATEGORY-ROUTE-LIVE C-0 checks exactly this header on the
CI build (localhost), not on production. **To close:** find why the Workers build serves the hub uncached (rewrite not taken,
or the header overwritten), fix it, and add the header check to the anonymous prod smoke (advisory first).

## CATEGORY-ROUTE-WARMUP (ADMIN-UX-5 release, 2026-12-13 — owner): C-0's 30 s window is shorter than one failed read

lib/exams/category-slugs-edge.ts reads the category list with a 1.5 s timeout and does not retry a failed read for 60 s
(BACKOFF). scripts/live/test_category_route.cjs C-0 waits only 30 s for a hub to be served by the cached route. One slow
first read (cold server on the runner) therefore fails C-0 although the route works: live dispatch 49039910776 C-0 failed
with no hub cached (`failing [C-0]`); the previous dispatch 49024785999 passed. **To close:** the gate's window covers one
backoff (≥ 1.5 s + 60 s + margin), or the gate triggers the read and waits for it, with a negative control that a broken
rewrite still fails C-0.

**Flaky under SPEED-RULES-1 (owner condition 3, 2026-12-13):** red in live dispatch 49039910776 (c1473d8f), green in the
next live dispatch 49050448743 (db691906: CATEGORY-ROUTE-LIVE 10/10) with no change to the category route, middleware or
gate. Non-security → not blocking; fix as above.

## STUDENT-READER-A11Y (ADMIN-UX-6 screenshots, 2026-12-13 — owner): exam guide reader has 32 px source links and 11 px text

The student exam guide reader (`components/exams/exam-module-reader-view.tsx`, also the admin Knowledge "Student
preview") renders each official source's open-link as a 32 × 32 px icon button (line ~119, `p-2` around a 16 px icon) and
the issuing authority at 11 px (`text-[11px]`, line ~111). Both are below the rules: touch targets ≥ 48 px, student
text ≥ 12 px (caption). Found by the ADMIN-UX-6 fixture layout check (desktop + phone, "5-document-published"). To close:
48 px link targets (or the whole source card as one link), authority text at text-caption, a gate with a negative
control for each, and a student-page screenshot pair. Student UI: its own lane. Not blocking.

## KNOWLEDGE-APPROVE-FROM-STATE — HIGH PRIORITY, next small lane after ADMIN-UX-6 (ADMIN-UX-6, 2026-12-13 — owner): approve accepts any from-status

`AdminExamKnowledgeService.updateDocVersionReviewStatus` (services/exam-knowledge/admin-exam-knowledge.service.ts) sets
the new review status without checking the current one, so a direct call could move a DRAFT, an already APPROVED or a
PUBLISHED version to APPROVED. The admin UI only offers Approve on IN_REVIEW, and since ADMIN-UX-6 the action refuses an
approval unless all 10 review points are checked (server-side) and writes the EXAM_KNOWLEDGE_APPROVE audit row, but the
from-status is still not enforced (ADMIN-UX-6 kept the service byte-identical, owner option A). To close: approve
accepts only IN_REVIEW → APPROVED (refuse every other from-status with a clear error, ideally as a conditional update
`.eq('review_status', 'IN_REVIEW')` so two reviewers cannot race), update the service pin in ADMIN-UX-6 K-08 and the
action pin in ADMIN-UX-5 P-04, and a gate with a negative control per refused from-status. Security-relevant: one live
dispatch after the push.

**Lane ADMIN-SEC-1 (2026-12-13, owner-approved Step 0; admin + staff may approve):** built locally on branch admin-sec-1 —
draft migration `docs/database/drafts/NNN_draft_knowledge_approve_from_state.sql` (table `exam_doc_review_checks`, RLS on,
no policies, no client grants; `fn_exam_doc_review_check_set` + `fn_exam_doc_approve`, INVOKER, service role only), the
checklist saved per tick, Approve = one transaction from the reviewer's saved points (document, IN_REVIEW, latest version,
audit row inside), gates ADMIN-SEC-1 (offline) + ADMIN-SEC-1-LIVE (security shard). Closes when the migration is applied
and the lane is released (release train: no own live dispatch; the batch dispatch covers it).

## REVIEWER-NOT-AUTHOR (ADMIN-SEC-1, 2026-12-13 — owner; later lane): a reviewer can approve their own guide

ADMIN-SEC-1 makes Approve depend on the reviewer's own saved 10 points, and admin + staff may approve. Nothing stops the
person who wrote or imported a version from approving it: `exam_doc_versions` has no author column (only `author_type`).
To close: record who created / last edited each version (a column set server-side by createRevisionDraft, the importer
and updateDraftPayload), then refuse approval when the reviewer is that person (in `fn_exam_doc_approve`, with a live
negative control), and decide what happens when only one person reviews.

## CATEGORY-DELETE (ADMIN-UX-5, 2026-12-13 — owner D3): no way to delete an exam category — BUILT in ADMIN-DATA-1, closes at its release

The Categories ⋯ menu (Exams › Categories) offers only the existing actions: Edit name and address, and View on student
site ↗ (Live only). There is no category delete server action today, so ADMIN-UX-5 shipped no Delete item (owner D3). To
close: a guarded delete action (admin only) that refuses while the category has any exam (0 exams only), never touches an
internal category, sits behind a confirm naming the category, and a gate with a negative control for each rule. Then add
Delete to the ⋯ menu.

ADMIN-DATA-1 (branch admin-data-1): `deleteCategoryAction` (admin only) → `fn_category_delete` (one transaction: row lock,
internal refused, typed address must match, every FK to exam_categories counted, delete, EXAM_CATEGORY_DELETE audit);
icon files removed after the commit (a failure only warns); ⋯ menu "Delete category…" at 0 exams only; the confirm names
the category and says /exams/<slug> stops working. Gates ADMIN-DATA-1 (offline) and ADMIN-DATA-1-LIVE. Remove this entry
when the release is verified.

## CYCLE-NOTICE-STUDENT (ADMIN-DATA-1, 2026-12-13 — owner answer 3): official notice link on the student page

ADMIN-DATA-1 adds `exam_cycles.official_notice_url` (https only, isSafeUrl) and shows it in the admin Cycles card only. The
student exam page shows only the "Next:" date line (admit card / result now counted) and the cycle snapshot's posts
cell (total_vacancies). To close: show "Official notice ↗" (new tab, rel="noopener noreferrer", only when the link passes
lib/admin/cycle-input.ts isNoticeUrl) in the student Exam cycle block; BRAND2 P-07 budget for /exams/[slug] stays green;
phone + desktop screenshots before release.

## JOURNEY-TIMECAP (CI-SPEED-1 release, 2026-12-13): JOURNEY hit its time cap once with 0 FAIL lines

Live dispatch 49079097204 (73bba292), attempt 1: `JOURNEY FAIL exit 124 (timeout) — passed 10 line(s) · fail-lines 0`
(live-journeys, 07:03:54Z). The one automatic retry under the time-cap rule (re-run of the failed job, attempt 2) passed
13/13; the next dispatch 49088011771 passed 13/13. Before: 71–83 s in 49024785999 / 49050448743 / 49067528808. Not a
security gate (SPEED-RULES-1). **To close:** find which of the 13 steps stalled (the gate prints no per-step timing under
run-quiet), and give the stalled step its own bounded wait, or print a DIAG line on a timeout.
**Also check (owner):** whether the CI-SPEED-1 A layout — the live jobs now start together with `offline` instead of
after it — adds database load while the journeys run (more shards hitting the project database in the same minutes as
JOURNEY). Compare JOURNEY's step timings and the database's active sessions / CPU across dispatches before and after
3bbd3aad; if the overlap is the cause, stagger journeys or move JOURNEY earlier, without dropping a gate.

## QF1-BF3-ONCE (CI-SPEED-1 release, 2026-12-13): QF1-DB BF-3 failed once, not reproduced

Live dispatch 49067528808 (334b147c): `QF1-DB FAIL — passed 14/15 · failing [BF-3]` (mock_questions reference only
PUBLISHED / SUPERSEDED versions). The first BF-3 failure in 12 dispatches. Not reproduced: QF1-DB 15/15 locally; the E2E
fixture + BF-3's mock rebuilt in one rolled-back transaction gave n=0, fx=2; a read-only check found no bad rows; the
batched publish has no window (publish completes before any mock_questions insert; the helpers never commit). BF-3 now
prints DIAG lines on a failure (73bba292); it passed 15/15 in 49079097204 and 49088011771. **To close:** on the next
BF-3 failure, read the DIAG lines (condition, count, template slug, status, created_at) and fix the source; if it does not
recur in 10 dispatches, close it.

## LIVE-GATE-NO-DDL (CI-SPEED-1, 2026-12-13 — owner): live gates that run DDL against public.* on the project database

DDL inside a live gate's rolled-back transaction still locks the real object (ALTER TABLE / DISABLE TRIGGER = ACCESS
EXCLUSIVE on a production table until the rollback; CREATE OR REPLACE FUNCTION replaces a live function for that
transaction). Owner rule: none. Gate LIVE-ISOLATION-1 I-5 fails on any NEW one; these 12 are pinned (shrink-only, max 12)
— each pin goes when its gate is fixed (B-4 of PAY1-B6-LIVE was the 13th, fixed with migration 170):

| Gate (shard) | DDL | file:line |
|---|---|---|
| MOCK-SAFETY-LIVE (dbtail) | ALTER TABLE mock_tests DISABLE TRIGGER trg_mock_tests_publish_guard | scripts/live/test_mock_safety_live.cjs:209 |
| SINGLE-SOURCE-LIVE (dbtail) | ALTER TABLE exam_syllabus_nodes DISABLE / ENABLE TRIGGER | scripts/live/test_single_source.cjs:230, 239 |
| SYLLABUS-ALIAS-GUARD-LIVE (dbtail) | ALTER TABLE taxonomy_node_aliases DISABLE / ENABLE TRIGGER | scripts/live/test_syllabus_alias_guard_live.cjs:233, 235 |
| SYLIMPORT1 (db) | CREATE FUNCTION + CREATE TRIGGER on exam_syllabus_nodes | scripts/test_syl_import1.cjs:514, 516 |
| RLS (db) | CREATE TABLE / ALTER TABLE / CREATE POLICY on public.zz_* fixtures | scripts/test_sec_hotfix4_rls.cjs:351–438 (10 lines) |
| QUESTION-SUBTOPIC-MAP-LIVE (dbtail) | CREATE TRIGGER on question_subtopic_suggestions; CREATE OR REPLACE the 153 merge | scripts/live/test_question_subtopic_map_live.cjs:298, 61 (run at 372) |
| TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (dbtail) | CREATE OR REPLACE the 153 merge; create table public.<dummy> | scripts/live/test_taxonomy_merge_fk_live.cjs:49 (run at 195), 125 |
| TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE (db) | CREATE OR REPLACE the merge without its guard (NC-1..3) | scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs:56 (run at 236–239) |
| SEC-HARDEN-167-LIVE (dbtail) | CREATE OR REPLACE fn_mock_test_published (NC-4); DROP / CREATE POLICY on canonical_taxonomy_nodes | scripts/live/test_security_hardening_167_live.cjs:120 (run at 631), 637, 638 |
| MOCK-MEDIUM-LIVE (dbtail) | CREATE OR REPLACE the 161 fn_mock_build | scripts/live/test_mock_medium_live.cjs:71 (run at 330) |
| SECTION-CHOICE-GROUP-LIVE (dbtail) | CREATE OR REPLACE fn_mock_build_state (160) | scripts/live/test_section_choice_group_live.cjs:55 (run at 230) |
| PAY1-PUBLIC-READS-LIVE (security) | CREATE FUNCTION public.fn_public_leak_gate (P-N) | scripts/live/test_pay1_public_reads.cjs:184 |

Not counted: `scripts/live/_rollback-prep.cjs` (its DDL refuses anything but a throwaway local PostgreSQL —
assertLocalThrowaway), `--local` / `--pre` branches, pg_temp objects. To close each: move the negative control to the
local PostgreSQL proof (LOCAL_PG_TEST.md) or a pg_temp copy, or a narrow QA-only path as 170 did; keep the assertion; drop
its pin. Security / payment gates stay blocking while they are fixed. Next step after CI-SPEED-1 (owner).

## TIER-NOT-NULL (CI-SPEED-1, 2026-12-13 — owner decides later): make test_attempts.access_tier NOT NULL

Read-only count 2026-12-13 (after CI-DB-WAIT): `public.test_attempts` holds 0 rows (CONTENT-PURGE-1), 0 with a NULL
`access_tier`, 0 created after 151 without one. No app path can create one: `mock_test_id` is NOT NULL (002), 151's trigger
sets `fn_access_tier(…)` on insert (never NULL — PRO when no policy) and keeps it on update. The only way to a NULL tier is
migration 170's QA-only switch (`app.qa_fixture_null_tier`, PAY1-B6-LIVE B-4 — `supabase/migrations/20261213000170_qa_fixture_null_tier.sql`).
To close (owner decision): replace the switch with a NOT NULL constraint on `access_tier`, drop B-4's tier-less case and
`fn_pro_refund_eligibility`'s TIER_AT_CHECK_TIME fallback (151) with it. Not blocking.

## PICKER-TAG-PROP (ADMIN-UX-4 release, 2026-12-13 — owner): the coverage page hides the picker's status tag with CSS

/admin/coverage hides the shared exam picker's Live / Draft tag (the exam's status, not the course's) with a CSS rule on
its wrapper (`[&_[data-exam-tag]]:hidden` in `components/admin/lessons/coverage-matrix.tsx`; gate ADMIN-UX-4-COVERAGE
C-11). The no-JS fallback `<select>` still reads "· Live" in its option text, which CSS cannot hide. To close: give the
shared picker a hide-tag option (comes with ADMIN-UX-5 / #137), use it on the coverage page, drop the CSS rule and
update C-11. Not blocking.

**CLOSED by ADMIN-UX-5 (2026-12-13):** the shared picker has hideTag; /admin/coverage uses it (no-JS fallback options
too), the CSS rule is gone, and ADMIN-UX-4-COVERAGE C-11 checks hideTag (gate ADMIN-UX-5 P-01 covers the option).
Re-checked by ADMIN-BUTTONS-1 (2026-12-13): no CSS hide anywhere in the admin; gate ADMIN-BUTTONS-1 A-09 keeps it so.

## PILL-TABS-48 (ADMIN-UX-4 release, 2026-12-13 — owner): pill tabs are 44 px; coverage raises them to 48 per page

The shared pill-tab component (`components/admin/pill-tabs.tsx`, `min-h-11`, §17 "≥ 44 px") is raised to 48 px on
/admin/coverage only, by a wrapper rule (`[&_[data-pill-tab]]:min-h-12` in `components/admin/coverage/coverage-table.tsx`;
gate ADMIN-UX-4-COVERAGE C-08). To close: raise the shared component to 48 px site-wide (`min-h-12`; update the
ADMIN-UX-2-FIX F-09 pin and §17) and remove the per-page override — one lane, as it is a shared file. Not blocking.

**CLOSED by ADMIN-BUTTONS-1 (2026-12-13):** `pillTabClass` is `min-h-12` for every admin pill tab, the coverage wrapper rule
is gone, F-09 / ADMIN-UX-1B AB-09 / ADMIN-UX-2-S2 V-08 / ADMIN-UX-4 C-08 pin 48 px, and ADMIN-BUTTONS-1 A-08 refuses a per-page
override. docs/ux/DESIGN_SYSTEM.md §17.

## ADMIN-BUTTONS-2 (ADMIN-BUTTONS-1, 2026-12-13 — owner): hand-written admin buttons outside the five redesigned screens

ADMIN-BUTTONS-1 gave every shared button (DS Button / ButtonLink, legacy Button, the admin class helpers) the admin C+
look through the admin stylesheet, and converted the hand-written buttons on Exams, Syllabus, Coverage, Knowledge and
Categories. Hand-written `<button>` / button-styled links elsewhere in the admin keep their own classes until they carry
a marker (`adm-btn-primary|secondary|text|danger`, `adm-btn-sm` in table rows) or move to the shared Button.
Not every hit is a button: tabs, filter chips, segmented controls, cards, menu rows and dialog close icons stay as they
are. Files (raw elements found by the ADMIN-BUTTONS-1 scan, before sorting): `components/admin/adaptive/admin-adaptive-manager.tsx` (50), `components/admin/current-affairs/current-affairs-table.tsx` (18), `components/admin/rewards/rewards-studio-view.tsx` (15), `components/admin/adaptive/adaptive-analytics-view.tsx` (14), `components/admin/studio/focus-review.tsx` (11), `components/admin/admin-question-manager.tsx` (11), `components/admin/live-tests/admin-live-tests-manager.tsx` (10), `components/admin/current-affairs/current-affairs-editor-drawer.tsx` (9), `components/admin/admin-mfa-panel.tsx` (9), `components/admin/admin-bulk-import-studio.tsx` (9), `app/(site)/admin/live-tests/[id]/intelligence/event-intelligence-client.tsx` (8), `components/admin/current-affairs/current-affairs-review-workbench.tsx` (7), `components/admin/admin-sidebar.tsx` (7), `app/(site)/admin/master-tree/taxonomy-manager.tsx` (7), `components/admin/rewards/reward-editor-modal.tsx` (6), `components/admin/current-affairs/current-affairs-import-modal.tsx` (6), `components/admin/admin-patterns-manager.tsx` (6), `components/admin/current-affairs/current-affairs-quiz-modal.tsx` (5), `components/admin/admin-sections-manager.tsx` (5), `components/admin/premium/admin-premium-manager.tsx` (4), `components/admin/current-affairs/current-affairs-history-modal.tsx` (4), `components/admin/admin-users-manager.tsx` (4), `app/(site)/admin/live-tests/intelligence/macro-intelligence-client.tsx` (4), `components/admin/rewards/redemption-detail-modal.tsx` (3), `components/admin/current-affairs/current-affairs-prompt-modal.tsx` (3), `components/admin/current-affairs/current-affairs-preview-modal.tsx` (3), `app/(site)/admin/page.tsx` (3), `components/admin/test-programs/daily-program.tsx` (2), `components/admin/rewards/deactivate-modal.tsx` (2), `components/admin/refund-check.tsx` (2), `components/admin/current-affairs/current-affairs-diff-modal.tsx` (2), `components/admin/admin-question-reports-manager.tsx` (2), `components/admin/admin-mock-tests-manager.tsx` (2), `app/(site)/admin/lessons/page.tsx` (2), `components/admin/studio/studio-page.tsx` (1), `components/admin/studio/studio-drawer.tsx` (1), `components/admin/question-factory/review-queue-tab.tsx` (1), `components/admin/question-factory/question-factory-studio.tsx` (1), `components/admin/patterns/pattern-from-ai.tsx` (1), `components/admin/lessons/lesson-generator.tsx` (1), `components/admin/feedback-filter-bar.tsx` (1), `components/admin/bulk-import-modal.tsx` (1), `components/admin/admin-top-header.tsx` (1), `components/admin/admin-section-bar.tsx` (1), `components/admin/admin-search.tsx` (1).
To close: convert per area (one lane per area, attribute / class changes only), screenshot each area. Not blocking.

## PAY1-B6-CI-DETAIL (ADMIN-UX-3 release, 2026-12-12 — owner): PAY1-B6-LIVE's CI log does not name the failing check

Dispatch 48973985966 (main 9f07f240), live-journeys: `PAY1-B6-LIVE FAIL exit 1 — passed 5 line(s) · fail-lines 1 ·
failing [PAY1-B6]`. run-quiet keeps summary lines only, so the failing check id (A-1 … Z-1) and its error never reached the
log. To close: the gate prints a masked `DIAG PAY1-B6 check=<id> code=<sqlstate|no-code> msg=<≤200 chars, masked>` line
for every failure (run-quiet already passes DIAG lines through), with a negative control in the offline list. Payment
gate → a red PAY1-B6 still blocks; this only makes the next failure readable.

## PAY1-B6-QA-ISOLATION (ADMIN-UX-3 release, 2026-12-12 — owner): suspected collision on the QA exam in a parallel run

**Explained 2026-12-13 (CI-SPEED-1):** not the QA exam rows — a TABLE lock. B-4 ran `alter table public.test_attempts
disable trigger …` (scripts/live/test_pay1_b6.cjs:189 before the fix; ACCESS EXCLUSIVE, lock_timeout 3 s) while
PAY1-REVOKE-LIVE (security shard) held its 125-s transaction with `test_attempts` writes (test_pay1_revoke.cjs:209 / 225 /
242). In 13 of the last 14 live runs REVOKE started 1.5–5 min AFTER B6; in 48973985966 it started 21 s BEFORE and B6
failed at B-4 after 5 passed lines. **Fix (local, not released):** draft migration 170 (QA-only switch) + B-4 without DDL +
LIVE-ISOLATION-1 (no new DDL in a live gate). Closes when 170 is applied and two live dispatches are green.

Same failure as PAY1-B6-CI-DETAIL. PAY1-B6 passed 16/16 in the 10 earlier live runs (incl. nightly 48965342704 on
0da4402c, three hours earlier) and 16/16 locally on 9f07f240, alone, on the same database right after the dispatch. The
CI failure came after 5 passed lines, i.e. at or right after B-4, which builds three QA fixture mocks on the inactive QA
exam (`_qa-mock.cjs` qaFixtureMock, cycle year 2063) inside its rolled-back transaction — while the parallel shards'
gates also write to the QA exam. **Suspected, not proven** (no failing-check detail). To close: once PAY1-B6-CI-DETAIL
shows the check and error, either give PAY1-B6 its own QA exam / cycle key that no other gate uses, or take a
transaction-level advisory lock on the QA exam shared by every gate that writes to it; then prove it with a forced
parallel run. Payment gate → blocks when red.

## SMOKE-MISTAKES-DATA (ADMIN-UX-3 release, 2026-12-12 — owner): the student smoke's /mistakes check depends on leftover data

SMOKE-MISTAKES-DATA — student smoke's /mistakes detail-link check assumes the QA student already has a recorded mistake
(database state). After the 169 purge and the nightly's fixture cleanup there may be none. Fix later: the smoke should
either create its own mistake via a QA fixture attempt or accept the proper empty state ("no mistakes yet") as a pass —
never depend on leftover data. Seen: `scripts/smoke/signed-in-smoke.cjs student-pages --all` on e65079da after nightly
48965342704 — every other student check passed; /mistakes rendered its "Mistakes" heading without a detail link (twice).

## ADMIN-STALE-GATES (ADMIN-UX-3 release, 2026-12-12 — owner): admin exam gates outside CI that are already stale on main

Not in the CI offline list and already out of date before ADMIN-UX-3 (left untouched): `scripts/test_draft_readiness_publish_flow.cjs`
(expects "Readiness & Publish" / `&step=6` on the list), `scripts/test_exam_cleanup_and_management.cjs` (reads the old
`app/admin/...` paths), `scripts/test_controlled_exam_deletion.cjs`, `scripts/test_phase3j_exam_onboarding.cjs`,
`scripts/test_types1_b6.cjs`. To close: re-point them at the current files or retire them. Not blocking.

## GAP2-4B-LIVE-UNPROVEN — CLOSED 2026-12-21 (the `--live` mode was dropped, EDITOR-LIVE-E07; nothing left to prove) — (ADMIN-UX-2 Screen 2 release, 2026-12-12 — owner): rewritten GAP2-4b `--live` steps never ran

GAP2-4B-LIVE-UNPROVEN — ADMIN-UX-2 Screen 2 rewrote the browser steps of `scripts/test_gap2_4b_editor.cjs --live` (E-05
draft editor: role tab, Add section / Add unit, row focus + Enter, `[data-in-bank]`, Run checks, staff has no Publish;
E-06: Publish…, `[data-live-card]`, the version ⋯ menu, Archive version). The offline mode passes 7/7, but the live mode
writes to the QA exam and is not part of the CI live job, so the new selectors were never run. No live dispatch was needed
for the release (UI only; SPEED-RULES-1). To close: run the gate once in `--live` mode (live gates one at a time,
CI-DB-WAIT first) and fix any selector that fails. Not security, data-integrity, payment or auth → not blocking.

## ROLLBACK-154-LOCAL-PROOF (owner, 2026-12-09): the full rollback-154 proof runs only on a manual local PostgreSQL, not in CI

ROLLBACK-154-LOCAL-PROOF — since LIVE-WRITE-SCOPE (owner 2026-12-09) the project database only proves that rollback 154
REFUSES while a PUBLISHED version holds mapping positions (SYLLABUS-MAP-B1-LIVE D-7, EXAM-INTAKE-E1-LIVE E-12 / E-13, READ
ONLY, nothing cleared, negative controls NC-D7 / NC-E12 / NC-E13). The full proof — guarded data cleared (positions, subject
pastes, EXAM_INTAKE outlines) → the rollback runs → the expected schema state — moved to the gates' `--local=<port>` mode
on the throwaway local PostgreSQL (docs/database/LOCAL_PG_TEST.md; `clear154Guarded` and `assertLocalThrowaway` refuse
anything else). The repo's local harness (scripts/db/local-pg.cjs, R-8 in scripts/db/test-backup-resilience.cjs) runs
**only by hand on the owner's PC**: it needs the EDB binaries in C:\pg17-local and a verified resilient backup, and it is in
neither the CI offline list nor a CI job. **Not proven anywhere automatically:**
- B1 D-7L: rollback 138 (chain 154 → 139 → 138) removes every 138 object; exam_syllabus_nodes back to its original columns.
- E1 E-12a: SSC CGL course outline (en + hi) and lesson list identical with 154 and without it.
- E1 E-12b: the read-model delta. The local copy has no lessons (non-personal tables only), so it checks "identical"; the
  project-database variant (EXACTLY one leaf: "Number System" servable lessons 1 → 0) is now **proven nowhere**.
- E1 E-12c (reported only) and E-13L: the 3 functions hash back to the pre-154 definitions; every 154 object gone.
- The same pattern, same reason: FEEDBACK-1-LIVE FB-7L (rollback 156 drops the table once no row is left) and
  PATTERN-INTAKE-P1-LIVE P-7L (rollback 157 after every choice group / PATTERN template is cleared).
Manual run today: `node scripts/db/local-pg.cjs up --dir=<dir>`, then `node scripts/live/test_syllabus_map_b1.cjs --local=54329`,
`node scripts/live/test_exam_intake_e1.cjs --local=54329`, `node scripts/live/test_feedback1.cjs --local=54329`,
`node scripts/live/test_pattern_intake_p1.cjs --local=54329` (one at a time), then `local-pg.cjs down`.
**Done when** a CI job (or the offline list) starts a throwaway PostgreSQL 17 (e.g. a `services: postgres:17` container
with the repo's schema + non-personal rows, or a schema-only build from the migrations), runs those four gates with
`--local` on every push that touches supabase/migrations, docs/database/rollback or these gates, and D-7L, E-12a, E-12b
(with a lesson fixture that reproduces the "Number System" case), E-13L, FB-7L and P-7L pass there.

## TAXONOMY-MOVE-QA-FIXTURE (migration 168, 2026-12-10): moves into / out of a QA fixture topic are not refused

TAXONOMY-MOVE-QA-FIXTURE — 168 (TAXONOMY-MERGE-QA-FIXTURE-GUARD, owner decision 2026-12-10) refuses only MERGES into or
out of a QA fixture (canonical_taxonomy_nodes.is_qa_fixture, 167). fn_taxonomy_move_node (116, unchanged) can still move
a real SUBTOPIC under the QA fixture topic (or a subtopic of it under a real topic). It re-points no question
(questions.canonical_topic_id stays), so no question becomes hidden or visible, but the tree then mixes a real subtopic
into the hidden fixture topic (questions.subtopic_id under a different topic than canonical_topic_id). Also open: the
admin taxonomy page shows its generic "could not be saved" for the 168 refusal (mapTaxonomyDbError in
services/taxonomy/taxonomy.service.ts has no TAXONOMY_MERGE_QA_FIXTURE case). **Owner condition:** decide whether moves
get the same refusal (a migration replacing fn_taxonomy_move_node with an anchored first-statement check, as 168) and
whether the admin page names the refusal.

## TAXONOMY-MERGE-164 (incident, 2026-12-09): every taxonomy merge failed after migration 164 — fix 165 built, NOT applied

TAXONOMY-MERGE-164 — 164 (QUESTION-SUBTOPIC-MAP, applied) added question_subtopic_suggestions with two foreign keys into
canonical_taxonomy_nodes and, on purpose, service_role SELECT + INSERT only (QSM-3). fn_taxonomy_merge_nodes (153, SECURITY
INVOKER, called as service_role) re-pointed EVERY foreign key into the tree that was not in its NOT IN list, so since the
164 apply every merge fails with `permission denied for table question_subtopic_suggestions` (42501). Broken live gates:
CA1-TAXONOMY F-1 / F-2 / F-4, CA2-INTAKE C-2, SINGLE-SOURCE S-5a / c / d, SYLLABUS-ALIAS-GUARD AG-7.
**Why no gate caught it:** the merge was catalogue-driven (implicit: "everything not excluded is re-pointed"), so a NEW
table changed its behaviour without touching its code; no gate tied "a new FK into the tree" to the merge, 164's gates did
not grep for fn_taxonomy_merge_nodes (it is not in 164's SQL), and the merge's own gates only run on a live dispatch after
the apply. **Fix (owner: forward fix, 2026-12-09):** migration 165 (`20261209000165_merge_skip_subtopic_suggestions.sql`,
rollback `165_rollback.sql`) — the merge lists every FK column explicitly as UPDATE (39) or SKIP (11, reason per line;
both 164 columns SKIP, service_role keeps no UPDATE) and fails closed (`TAXONOMY_RULE: merge blocked: <table>.<column>
references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes`) before any lock or write. A
pending suggestion on a merged (inactive) source is refused at approval by the 164 fit rule (SUBTOPIC_NOT_IN_TOPIC).
Gates: TAXONOMY-MERGE-FK-CLASSIFIED (offline: every FK in the migrations must be classified in the 165 function) and
TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (pg_constraint vs pg_get_functiondef; dummy FK table → refused), QUESTION-SUBTOPIC-MAP-LIVE
QSM-7 / NC-7. **Done when** 165 is applied (backup + TLS → `--pre` runs → apply) and the live gates above, CA1-TAXONOMY,
CA2-INTAKE, SINGLE-SOURCE and SYLLABUS-ALIAS-GUARD pass on the project database.

## LIVE-REAL-ROW-WRITES (owner, 2026-12-09): live gates that still change REAL rows inside their rolled-back transaction

LIVE-REAL-ROW-WRITES — the LIVE-WRITE-SCOPE sweep (2026-12-09) found writes that are not database-wide in the
clear154Guarded sense but still change real (non-fixture) rows on the project database, each inside a transaction that is
always rolled back. They are reviewed exceptions in QA-EXAM-GUARD Q-6 (scripts/test_qa_exam_guard.cjs, marked OPEN) or
pinned to a real id the gate looks up, so a NEW one fails offline but these stay until fixed:
- wide (Q-6 OPEN): `delete from public.site_gallery` (SITE-GALLERY-LIVE), `delete from public.site_media` (SITE-MEDIA-LIVE),
  both in SITE-MEDIA-NO-EMAIL — each empties the real table to test from empty; `update public.app_settings set
  founding_limit = 1` and `update public.pro_plan_versions … 'PRO_3M' and version = 1` (F9-PRICING); `update
  public.exam_categories … where slug = 'banking'` (EXAM-CATEGORIES C-2); `update public.reward_policies … 'LESSON_COMPLETED'`
  (COURSE-UX1, a negative control).
- pinned to a real row the gate selects: test_ca1_taxonomy.cjs (3 real questions re-pointed to a fixture topic),
  test_ca7.cjs (is_internal on the real parent topic of a fixture), test_lesson_prompt_2.cjs (subject_type on the first real
  SUBJECT / TOPIC), test_suite_scope_controls.cjs C-3 (a real node outside the touch-set and the fixture subject),
  test_ca3_lessons.cjs (a real LEGACY_MDX version, refusal probes), test_pay1_b6.cjs A-2 (the access policy of an existing
  mock), test_pay1_b2a.cjs (series_id of the oldest real mock), test_single_source.cjs S-3 (a DRAFT created on SSC CGL — a real exam — and its units).
**Owner decision 2026-12-09:** "convert the 8 gate writes on real rows to QA fixtures (they lock production rows even when
rolled back)" — the 8 pinned writes above (CA1-TAXONOMY, CA7, LESSON-PROMPT-2, SCOPE-CONTROLS C-3, CA3-LESSONS, PAY1-B6 A-2,
PAY1-B2A, SINGLE-SOURCE S-3).
**Done when** each of these works on rows the gate creates (a QA exam / QA category / QA plan / QA settings row where the
function under test can be pointed at one), or proves a refusal instead, or is moved to its `--local` mode; and Q-6 has no
OPEN exception left.

**Status (2026-12-10, before CONTENT-PURGE-1).**
- **Converted, on branch `live-real-rows`:** the 8 pinned writes above, plus every gate that read real questions or mocks.
  They now use QA fixtures: bank questions under the permanent topic from migration 166, and fixture mocks from
  `scripts/live/_qa-mock.cjs`.
- **Retired real-row baselines (owner E3):**
  - QBKEY1 K-9: the 113 pre-087 versions and their hashes (versions 56049b3694c7, options ac7af53d81e7, answers
    06afec0c4af2).
  - QBKEY1 K-10: the 8 hard-coded CA-4 ids and their audit rows (still listed offline in K-7s).
  - QBKEY1 K-9b, K-6 and K-14: the probes that used real rows.
  - QF1-DB: `exist.answers >= 1`, plus SEL-1's real mock and real questions.
  - MOCK-SAFETY ML-13: the real SSC GD bank.
  - **Transitional:** QBKEY1 K-9b still tolerates the 8 CA-4 ids. Remove that after CONTENT-PURGE-1.
- **Still open (owner 2026-12-10, not part of this release):**
  - **SINGLE-SOURCE S-3, outline half (local proof):**
    - On the project database, 153's guard refuses new outlines on `exam_syllabus_nodes`. So the gate's own fixture source
      carries no outline there, and S-3 proves only the copy.
    - The "outlines are never copied" half runs in `--pre` and `--local` only. S-1b (153 md5 pin) and S-6 (COPY_STRIPS)
      still cover the stripping.
    - **Done when** S-3's full proof runs in a throwaway local Postgres (R-8 style) in CI, or 153 gets a QA-exam fixture
      path.
  - **GAP2-4A G-11 / G-13:** they delete, re-seed, publish and archive the real SSC GD seed while it is a DRAFT (rolled
    back). Today GD v2 is PUBLISHED, so the branch does not run. Convert it to the QA exam.
  - **SINGLE-SOURCE S-5r:** a refused `fn_taxonomy_merge_nodes` on two real CGL subtopics. S-5b covers the same refusal
    on fixtures; drop S-5r or move it to fixtures.
  - **The 8 Q-6 OPEN exceptions:** `site_gallery` and `site_media` (SITE-GALLERY-LIVE, SITE-MEDIA-LIVE,
    SITE-MEDIA-NO-EMAIL), F9-PRICING ×2, EXAM-CATEGORIES C-2, COURSE-UX1.

## MM-NC1-ORDER (MOCK-MEDIUM release, 2026-12-09): MOCK-MEDIUM-LIVE NC-1 depended on uuid order — FIXED in the next release

Dispatch 48254829448 (main 71ab19ad), db shard: MOCK-MEDIUM-LIVE failed only NC-1 (18 lines passed); it had passed locally
twice. Cause: the gate creates every fixture question in ONE transaction, so `now()` gives them the same `created_at`
and `fn_mock_build`'s "oldest first" (`created_at, id`) falls back to the random uuid; NC-1 (medium filter removed → MM-1
must fail) caught the mutation only when a Hindi uuid sorted first. Not a product defect: real questions are created in
separate transactions. **Fix (QUESTION-SUBTOPIC-MAP release):** each fixture question gets its own increasing
`created_at` (`clock_timestamp()`, pinned by id), so "an older Hindi question exists" holds by construction. **Done when**
MOCK-MEDIUM-LIVE passes NC-1 deterministically (local runs + the next dispatch).

## DB-SHARD-TIME-CAP (MOCK-MEDIUM release, 2026-12-09): the live-gates db shard runs at its 52-minute job cap

Dispatch 48254829448 (main 71ab19ad): attempt 1's db shard took 50 min; the rerun (attempt 2) ran ALL 38 db gates green
(0 FAIL lines) and log-scan OK at 09:36:21, then hit `timeout-minutes: 52` during post-job cleanup (09:36:25) → the job
shows "cancelled". The shard has no headroom left (B1 / E1 / MOCK-MEDIUM / QUESTION-SUBTOPIC-MAP gates added). **The task:**
split the db shard (e.g. db-a / db-b by measured gate time from live-gate-caps.json) — never raise the timeout, never drop
a gate. **Owner decision 2026-12-09:** "split the db shard in CI-LEAN-2". Note: TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (165) joined
the db shard on 2026-12-09 (cap 180 s), so the shard has even less headroom until CI-LEAN-2.
**Done when** every live shard finishes with ≥ 15 % headroom under its cap on two consecutive dispatches.
**Status: done by CI-LEAN-2 (2026-12-10, local branch `ci-lean-2`), pending a dispatch to prove it.**
- A conflict-free PARALLEL split of ≤ 35 min per shard does not exist. 32 of the 36 gates share one object group
  (≈ 53.6 min).
- So the list is cut in two SEQUENTIAL shards, in the same order:
  - db: 18 gates, 28.4 min pinned, timeout 45;
  - dbtail: 17 gates, 29.0 min pinned, timeout 45. It runs in the new job `live-gates-tail`, which needs `live-gates`.
- Pinned times, the conflict map and the order are in gate CI-LEAN-2-DB-SHARDS (offline list) and in
  `docs/ops/CI_SPEED_1.md` "CI-LEAN-2".
- Wall-clock of a live run ≈ 63 min.
- **Released 2026-12-10** (main e74a4c20, version bb24e070).
- **Dispatch 1 of 2:** 48484241036, green on the first attempt with no reruns.
  - db took 31 min of 45 (31 % headroom).
  - dbtail took 25 min of 45 (44 % headroom).
  - A live run now takes about 56 min of wall-clock, not the ≈ 63 min estimated.
- **Still open:**
  - One more dispatch with ≥ 15 % headroom on both shards. That closes this entry.
  - Then put the measured seconds for QUESTION-SUBTOPIC-MAP-LIVE and TAXONOMY-MERGE-FK-CLASSIFIED-LIVE into `MEASURED`,
    in place of their caps.
  - A parallel split needs CI-SPEED-1 phase 2.

## MOCK-SECTIONAL-NO-REUSE (owner, 2026-12-09): no-reuse for sectional mocks when each section has 100+ published questions

MOCK-SECTIONAL-NO-REUSE — no-reuse for sectional mocks when each section has 100+ published questions (owner 2026-12-09;
Q7 currently applies to full mock series only, sectional and daily mocks keep reuse). Today the MOCK-MEDIUM Q7 rule
(migration 163, `fn_mock_question_used_elsewhere` / `fn_mock_in_full_series`) counts only full-series mocks.
**The task (when every section of an exam + medium has 100+ published questions):** extend the no-reuse rule to the
exam's sectional mocks, with an offline gate and a live gate (negative control: a sectional mock reusing a question is
refused once the threshold is met; below it, reuse stays allowed). **Done when** sectional mocks of an exam that meets the
threshold never share a question, and daily mocks keep reuse.

## CHOICE-GROUP-LIVE-ADAPTIVE (SECTION-CHOICE-GROUP, 2026-12-08): group support for live tests / adaptive

Migration 161 gives mocks "choose one" sections (SSC GD: English OR Hindi), honoured by the normal mock runtime only.
Live tests (`live_test_events` → `freezeLiveInstance` → the live runner, `fn_evaluate_live_test_event`) and adaptive
tests (`adaptive_test_configs` → `startOrResumeAdaptiveAttempt`) do not read `choice_group`: they would serve and score
every alternative. Until they support groups, every entry point refuses a mock or pattern that has a choice group —
`CHOICE_GROUP_UNSUPPORTED`, through the one helper `refuseChoiceGroups` (lib/mocks/choice-guard.ts, admin reads; the rule
in lib/mocks/choice.ts): createLiveEvent,
freezeLiveInstance, the live runner start, the adaptive start (config pattern + container mock) and the adaptive config
save; a read error refuses too. The database backstop: an attempt insert on a grouped mock without a choice is refused
(CHOICE_REQUIRED). Gate: SECTION-CHOICE-GROUP C-1..C-3 (N-14..N-17). **The task (when live tests or adaptive are
switched on and a grouped exam needs them):** the live paper freeze, runner, scoring / ranking and the adaptive selection
take the student's choice like the mock runtime (chosen_section_ids), then the refusal is removed with its gate checks.
**Done when** a grouped mock runs as a live test and as an adaptive test with only the chosen member served and scored,
each with a live gate and a negative control.

## WORKTREE-NPM-CI (owner, 2026-12-08 — backlog, not in the ADMIN-SHELL release): worktrees get a real `npm ci`

Worktrees (`E:\cl-release-1`, `E:\cl-admin-shell`) were set up with `node_modules` as a directory **junction** to
another checkout's `node_modules` instead of their own install. Next's output file tracer leaves out files that
resolve outside the project root, so `SHARP-TRACE` fails locally in every junctioned worktree (cl-admin-shell,
2026-12-08) while it is green in CI (runs 47986105416, 48013939063). Every local offline run therefore has a false red.
**The task:** the worktree setup (RELEASE_RUNBOOK "Parallel work" and any helper script) runs `npm ci` inside the new
worktree. No junctions and no symlinks. No `.env.local` copy either: DB tools read the main checkout's file. If a
helper script is added, it refuses an existing `node_modules` link (negative control: a junction in place gives a
FAIL). **Done when** a fresh worktree passes `node scripts/ci/run-offline-local.cjs` N/N, SHARP-TRACE included, with no
manual steps beyond the documented ones.

## DRIFT1C-NAV (2026-12-08): three nav checks of the DRIFT-1c suite fail on main

`node scripts/test_drift1c_features.cjs` reports 43/46 on origin/main 0ac76f0 (checked in a clean worktree, before
LIVE-CERT-KEY-GUARD): `NAV battles link gated in the UX-1b shell`, `NAV dashboard battle card gated` and
`NAV admin sidebar hides /admin/adaptive and /admin/live-tests when off`. They read nav markup that has moved since the
suite was written; they are not about the flags or the signing key. The suite is **not** in the offline list, so CI does
not see it. **To do:** re-point the three checks at the current nav sources (same rule: a flag that is off hides the link
/ card), then decide whether the suite joins the offline list.

## LIVE-CERT-049 (2026-12-08): the DB-side certificate signer and certificates signed with the old constant

Migration `20260909000049_phase5e2_certificates_and_verification_rpc.sql` (line ~301) signs in SQL with the repo
constant (`hmac(v_payload_hash, '<old constant>', 'sha256')`). The ledger (migration 064) lists 049 as
SUPERSEDED_NOT_APPLIED, so production has no such function today — but the migration that brings live tests back must
**not** reuse that text. **To do when live tests return:** (1) the DB signer takes the key from a server-side secret
(e.g. passed by the server from LIVE_CERTIFICATE_SIGNING_KEY_V1, or a Vault secret), never from SQL text; a gate fails
on any literal key in a migration; (2) inventory any certificate rows signed with the old constant (expected 0 — live
tests never ran in production; verify read-only) and, if any exist, mark them as `key_version = 'v0-retired'`, re-sign
with the new key or revoke, and make verification refuse v0; (3) document key rotation (v2) before the flag turns on.
App side is already guarded (LIVE-CERT-KEY-GUARD: missing / short / retired / test-only key → FEATURE_LIVE_TESTS off,
signing throws).

## LOGO-UX1-E2E-FLAKE (SPEED-RULES-1, 2026-12-08): the gate threw in CLEANUP once (db shard)

**CLOSED (STABILITY-1, 2026-12-14 — live dispatch 49173790888 on bca8931d: LOGO-UX1-E2E PASS 15/15, all jobs green):** it never failed in
CLEANUP. (1) **The label:** `finally` set `phase = 'CLEANUP'` before the outer `.catch` printed the throw, so every
throw since bd2a19ac (2026-12-05) was reported as `failing [CLEANUP]`. The line counts fit only this: 14 passed = threw
in **L-8** (48973985966, 49039910776), 13 passed = threw in **L-10** (49004796734, 49144057357); `warns 0` everywhere.
Now `thrownPhase` is recorded before `finally`. (2) **The throw:** reproduced locally (4 of 5 runs red,
`L-8 (threw) — TimeoutError · locator.waitFor` on the ⋯ menu's Guides item). Event trace: the row's ⋯ menu
(`exam-row-menu.tsx`) closes on any scroll; the click first scrolls the row (below the fold of the shell's scroll
container) into view, the browser dispatches that scroll event on the next frame, after the click opened the menu, and
the menu closes 1–2 ms later. Pre-scrolled: stays open 2/2; direct: closes 2/2. A test-only race (a person can't
scroll and click in one frame), not a product bug. Both menu clicks (L-10, L-8) now scroll into view and wait two
animation frames first. Also: explicit 45 s row waits, and a load-failed exams page is named
`<phase>-EXAMS-LIST-LOAD-FAILED`. No check relaxed, no retry. **Proof:** negative controls (local-only
`LOGO_UX1_FAULT`) → `failing [L-8]` (passed 14) and `failing [L-10-EXAMS-LIST-LOAD-FAILED]` (passed 13); 5 local runs
in a row **15/15 green** (before the fix: 1 of 5); read-only check after: 0 fixture bodies, QA exam override clear, 0
objects in its folder, 0 orphan `orgs/` folders. (Step 0's "cleanup doesn't clear logo_override_path" was wrong: it's a
generated column, cleared by nulling the sha.)

**Not a parallel-shard collision (CI-SPEED-1, 2026-12-13):** in both 2026-12-12 failures (48973985966 13:27:39–13:29:03,
49004796734 18:37:17–18:38:35) it ran as dbtail's last gate after every other live job had finished — nothing ran beside it.
Stays open as below (owner: separate item).

Dispatch run 48047851904, **attempt 4** (db shard): `LOGO-UX1-E2E` threw in CLEANUP — 7 lines passed, the failing line
was `[CLEANUP]` (the thrown message did not reach the summary). It passed attempts 1-3 on the same SHA 0ac76f0.
Read-only check afterwards: 0 fixture orgs, 0 orphan org-logo objects, the QA exam override clear, the SSC logo row
untouched — the cleanup's effect was complete; only the report threw. Non-security → SPEED-RULES-1 (not blocking);
OPS-LEAN-1 closed by the owner 2026-12-08. **Fix (small-fixes-zepto, 2026-12-08):** `scripts/e2e/logo-ux1.cjs` prints
the thrown error's code and a masked message (hosts, e-mail addresses, UUIDs masked; ≤ 200 chars) for every throw, and
each CLEANUP part (fixture body, QA exam override, SSC read, browser close) is caught on its own as
`FAIL  CLEANUP <part> (threw) — code … · …` (still a failure; no check relaxed, no retry added; step names unchanged).
**Watch** the next live runs; when it throws again the line names the part and the error code — fix that cause then.

**Again 2026-12-12 (ADMIN-UX-3 release, dispatch 48973985966 on 9f07f240, dbtail shard):** `passed 14 line(s) ·
fail-lines 1 · failing [CLEANUP]`. 14 = all 13 functional steps (incl. L-9a / L-6 / L-10 / L-8, which ADMIN-UX-3 re-pointed
to /admin/exams/bodies and the row ⋯ menu) + one of the two CLEANUP checks; the other CLEANUP line failed. ADMIN-UX-3 did
not touch the cleanup code. Read-only check right after: 0 `qa-logo-fixture-*` bodies, the QA exam override path / alt /
sha all null, 0 objects under the QA exam's storage folder, 0 orphan `orgs/` folders, 0 `exams/` folders for missing exams,
the SSC row unchanged since 2026-10-31 — nothing left behind, so the failing line was a read, not a leftover. Likely: the SSC
read (`ssc()` returns null on a read error → before ≠ after) or the fixture lookup returned an error once. **Gap:** run-quiet
drops the FAIL line, so the part is not in the log. To close: print the failing CLEANUP line (or a DIAG line) through
run-quiet, and treat a read error in `ssc()` as a retry, not a mismatch. Non-security → SPEED-RULES-1 (not blocking).

**Again 2026-12-13 (ADMIN-UX-5 release, dispatch 49039910776 on c1473d8f, dbtail shard):** `passed 14 line(s) ·
fail-lines 1 · failing [CLEANUP]` — the same shape as 48973985966 (also red in 49004796734 on 673be86c). ADMIN-UX-5 did not
touch the logo code or the cleanup. Third red in five dispatches → the "watch" phase is over; schedule the fix above.

**Again 2026-12-13 (ADMIN-DATA-1 release, the batch's final dispatch 49144057357 on a0792b70, dbtail):** `passed 13 line(s) ·
fail-lines 1 · failing [CLEANUP]` (pin 15); every other dbtail gate and every other live job green. Also red the same way in dispatch
49039910776. ADMIN-DATA-1 adds only `deleteCategoryAction` to logo-actions.ts (45 lines, none removed) and does not touch
bodies, exam logos or this gate. Read-only check right after: 0 `qa-logo-fixture-*` bodies, the QA exam override clear,
0 orphan `org-logos/orgs/*` objects — nothing left behind. Non-security → SPEED-RULES-1 (not blocking). **4th occurrence**
(48973985966, 49004796734, 49039910776, 49144057357). The failed job rerun once (owner): **attempt 2 green**, LOGO-UX1-E2E
15/15, the whole dispatch green → batch closed. **Fix lane scheduled next** (owner, 2026-12-14): make the failing CLEANUP part
name itself in the summary, then fix that cause.

## FLAKY-RELEASE1-LIVE (SPEED-RULES-1, 2026-12-08): three non-security live gates failed once, green on the rerun

Live dispatch 47969043741 on c2d9b81 (RELEASE-1), attempt 1 red → attempt 2 (failed jobs only) green for:
- `SMOKE-STUDENT-MISTAKE-1` (live-journeys) — failing `/mistakes/[id]` (qa-student mistake detail)
- `SMOKE-ADMIN-PAGES-3` (live-gates pages) — failing `/admin/questions` ("Question bank" heading)
- `LESSON-PERF-B3-LIVE` (live-gates dbfree) — `L-x the gate ran to the end` (the gate threw)
All three ran against the CI build on localhost:3100 and passed on the rerun → flaky, not blocking (SPEED-RULES-1).
The CI log keeps summaries only, so the first-attempt messages are not known. **The task:** reproduce or make each
gate's failure message reach the summary (masked), then fix the cause. **Done when** each passes 3 consecutive live
runs, or the cause is fixed with a negative control.

**Again 2026-12-13 (ADMIN-UX-5 release, dispatch 49039910776 on c1473d8f, dbfree shard):** `LESSON-PERF-B3-LIVE`
`passed 2 line(s) · fail-lines 1 · failing [L-x]` (the gate threw); green in the previous dispatch 49024785999.
ADMIN-UX-5 changed no lesson, student-route or middleware code.
**Flaky under SPEED-RULES-1 (owner condition 3):** green in the next live dispatch 49050448743 (db691906,
LESSON-PERF-B3-LIVE 5 lines, 0 fail) with no lesson change in between — runs 49039910776 (red) / 49050448743 (green).

## BACKUP-SEAL-CHECK (169 release, 2026-12-11 — owner): pre-168 backup manifest seal "missing or broken"

**What:** `scripts/db/backup.cjs pre-169-content-purge --resilient` (2026-12-11 13:07 UTC) reported for the previous
backup `pre-168-merge-guard-2026-12-10T19-15-32-resilient`: "manifest seal missing or broken", so it took a FULL backup
instead of an incremental one. The new backup (pre-169-content-purge-2026-12-11T13-07-17-resilient) verified 100 %;
local-pg `up` restored from the pre-168 backup without a seal complaint the same day. **The task (no action yet):**
find out why the pre-168 seal is missing or broken (written at all? changed after writing? sealed by an older tool
version?), check every backup still kept for a valid seal, and make the backup tool or a gate report a broken seal on
the backup it has just written — a restore must never depend on an unsealed manifest.

## WORKER-STARTUP-CPU (GATE-SPEED release, 2026-12-10 — owner): 10021 again — CF-STARTUP-CPU is still open

**WORKER-STARTUP (2026-12-17, owner: option A) — built, waits for its first deploy's `STARTUP-CF startup_time_ms`:** two more
refusals at 21.2 MiB (49828253635, 49888983870), each accepted on attempt 2 with the same bundle. ~97 % of startup was V8
parsing the one script; module-level work of our own is nothing. The page handler is now its own module
(`scripts/ci/worker-split.cjs`), parsed on first use by the new module registry (pinned by flag). Local: `wrangler check
startup` ~600 → ~80 ms on a quiet laptop (1,082–1,534 → 94–150 ms on a busy one); process CPU at boot 1,313 → 406 ms median;
boot + first page request 2,688 → 1,688 ms. Not affected: total size (WORKER-SIZE stays). Close this and CF-STARTUP-CPU when
the production number is ≤ 500 ms.

**What:** cloudflare-deploy run 48606512865 (4a15f483) failed at "Upload a new version (not serving traffic)" with
`Script startup exceeded CPU time limit. [code: 10021]`; nothing staged, production stayed on 07706eb (200). The commit
changed only `scripts/live/*` — the Worker bundle was identical to 07706eb, which uploaded fine at 15:24 UTC — so startup
is still sitting at the limit and crossing it on some uploads (the CF-STARTUP-CPU diagnosis below). The owner approved ONE
rerun of the failed job (attempt 2); a second 10021 means stop and investigate. **The task** is CF-STARTUP-CPU's: profile
startup (`wrangler check startup`, the startup-profile .cpuprofile wrangler writes on failure), list the module-load work,
propose the smallest changes to reach ≤ 50 % of the limit, report before changing anything; a gate keeps it there.

## CF-STARTUP-CPU — HIGH PRIORITY (RELEASE-1, 2026-12-08 — owner): worker startup is at Cloudflare's CPU limit

**STABILITY-1 (2026-12-14) — diagnosis + first fixes (also covers WORKER-STARTUP-CPU below):** startup is ~all V8
compiling the script (profile: 653 of 704 ms in the compile; module-scope JS ~30 ms; the wasm modules and the source map
0 ms), spread evenly over the bundle at ~15–20 ms per MiB of code (data ~10 ms/MiB). The runner's startup timing does
not predict 10021 (367 ms on a refused upload, under the 500 ms warn budget), so the guard is now on SIZE:
**WORKER-SIZE** (blocking, `scripts/ci/worker-size-budget.cjs`, fixed cap in `worker-size-budget.json`, raises =
owner only). Shipped fixes: S1 route client-reference manifests factored (`opennext-route-manifests.cjs`, every
manifest proved deep-equal), S2 build at a short path. S3 (the admin/mfa page's own supabase-js, 227 KiB) skipped:
removing it needs `ssr:false` (a behaviour change) for ~0.9 %. Not at ≤ 50 % yet: the split plan
(`docs/ops/STABILITY_1_SPLIT_PLAN.md`) and STARTUP-L2 / STARTUP-L3 are the next steps (owner decision).
**Measured (STABILITY-1, local, `wrangler check startup` ×5, same build path):** baseline 23,857 KiB, startup
min / median 661 / 676 ms → S1 20,892 KiB, 557 / 568 ms (−12.4 % size, −16 % median) → S1 + S2 (short path) 20,478 KiB,
559 / 586 ms (path data is cheap to compile; S2's size gain is larger on the runner: 32,171 path occurrences × 44 chars).
Projected CI script ≈ 20.5 MiB (was 25,342 KiB) → headroom ≈ 2.0 MiB under the 22,528 KiB cap; the real number is the
first deploy's WORKER-SIZE line. Negative control: a planted ~2.2 MiB import → `FAIL  WORKER-SIZE 23145 KiB > cap`.
**First deploy 49168959890 (61cee265, 2026-12-14): FAIL `WORKER-SIZE the dry-run bundle failed`, production untouched
(still a0792b7).** Cause: OpenNext writes absolute imports into handler.mjs (resvg / yoga wasm, the og font) pointing at
`$HOME/w/.open-next`; S2 moved `.open-next` back and deleted `$HOME/w`, so wrangler could not resolve them. The local
S2 test had bundled inside the short path, so it missed this. Reproduced locally (folder away → the same FAIL line) and
fixed: copy `.open-next` back and keep `$HOME/w` until the job ends (→ PASS 20,478 KiB). DEPLOY-GATE-1 G-8 gained the
"moved away" and "short-path folder deleted" variants. **Deploy 49172033289 (bca8931d): `WORKER-SIZE 20624 KiB ≤ cap
22528 KiB (headroom 1904 KiB, 8.5 %)`, startup 258 ms (info), smoke green, `/api/health` = bca8931** (was refused at 25,342 KiB).

**Why:** cloudflare-deploy run 47965565077 (c2d9b81) failed at the version upload with
`Script startup exceeded CPU time limit. [code: 10021]` ("Your Worker failed validation because it exceeded startup
limits"); nothing was staged, production unchanged. The earlier upload failure on 241ab98 (no error text printed then —
the masked wrangler tail came in eefaff2) went through on the next run, so startup is most likely sitting right at the
limit and crossing it on some uploads. **Rule (owner):** a second 10021 on the same release is a blocker — no further
deploy until startup is fixed. **The task:** build OpenNext locally (no upload), profile with `wrangler check startup`,
list what runs at module load (largest imports, top-level work), and propose the smallest changes to bring startup to
**≤ 50 % of the limit**; report to the owner before changing anything. **Done when** the measured startup is ≤ 50 % of
the limit and a gate keeps it there.

## CF-IMAGES-HEALTH — FIRST TASK AFTER RELEASE-1 (owner, 2026-12-07): the image pipeline is down on Cloudflare

**Priority:** the first task after RELEASE-1 ships — nothing else starts before it (owner).

**Finding:** the pipeline's own anonymous smoke against production (bd04198, and again on eeefc81f / fd04aa2):
`GET /api/health/image` → **503 `{ ok: false }`** (LOGO-P0). On Workers `loadSharp()` uses the Images binding
(`lib/images/cf-sharp.ts`); that path fails, so **admin logo, home-photo and brand-image uploads** fail in production
since the cutover (visitors are not affected: existing images are served from storage / assets). The probe swallows the
error by design (public route), and a short tail showed nothing.

**Owner decision (2026-12-07), built on release-1 (local commit, ships with RELEASE-1):**
- `/api/health/image` is **out of the promote-blocking smokes**: `cloudflare-deploy.yml` runs `anonymous-smoke.cjs` with
  `--image-health-advisory` (preview + post-promotion). It **still runs on every deploy**: `scripts/smoke/image-health.cjs`
  checks the preview and production and prints `WARN  CF-IMAGES-HEALTH …` plus a `::warning::` annotation on the run
  summary; it always exits 0, so it never blocks a promotion or triggers a rollback.
- **The endpoint is unchanged** (200 `{ ok: true }` / 503 `{ ok: false }`); ANON-SMOKE-LOCAL (no flag) keeps LOGO-P0
  blocking in CI.
- **Uploads say so:** when the pipeline is down, logo / home-photo / brand uploads show "Image processing unavailable: …
  nothing was saved. Your file is fine …" (`lib/images/unavailable.ts`), never "export it again". After a processing
  failure, `imageProcessingUp()` (lib/logos/logo-image.ts) draws a known-good image to tell a down pipeline from a bad file.
- Gates: DEPLOY-GATE-1 G-12 (+15 negative controls), CF-IMAGES-HEALTH (`scripts/test_cf_images_health.cjs`, U-1..U-7).

**The task (after RELEASE-1):** reproduce with `wrangler dev --remote` or a temporary log line on a preview version;
check that the account has Cloudflare Images (transformations) enabled for the binding; fix `cf-sharp.ts` or the binding.
**Done when** `/api/health/image` is 200 on production and a real logo upload works (owner checks the signed-in view).
Then decide with the owner whether LOGO-P0 goes back into the blocking smokes (remove `--image-health-advisory`).
**Decided 2026-12-15 (owner):** LOGO-P0 is blocking in both deploy smokes again — the flag and the warning-only steps
are removed by SMOKE-GOOGLE-CONFIG-1 (entry at the top).

## PERF-LEARN-TRIM (RELEASE-1, 2026-12-07 — owner): learn routes back to 110 kB First Load JS

**Finding:** the RELEASE-1 push run 47798569893 failed server-checks on BRAND2-PROBE P-07: `/learn/[...path]` and
`/hi/learn/[...path]` build to **111 kB > budget 110 kB** (main f6531d4 passed at ≤ 110). The shared client JS of the
learn routes grew by ~1 kB with RELEASE-1. To ship RELEASE-1 the owner raised **only those two budgets to 112 kB**
(`scripts/perf/route-budgets.json`, field `raised`; BRAND2 O-07 and CA6-SEO name them as the only ≤ 112 exceptions).
**The task:** find which RELEASE-1 change added the ~1 kB (landing-loop-1 vs cf-migrate-1: build each tip and compare
the route table / the shared chunks), trim it, then set both budgets back to 110 kB and remove the two exceptions from
O-07 and CA6-SEO. **Done when** both routes are ≤ 110 kB in CI and the budget file has no `raised` entries.

## CF-DEPLOY-SECRETS (RELEASE-1, 2026-12-07 — owner, before the first pipeline run)

The environment `cf-deploy` has the Cloudflare token / account id and the Google / Turnstile public values, but NOT the
three Supabase public build values (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` — today only in `ci-public`). A job reads one environment, so add the same three values to
`cf-deploy` (GitHub › Settings › Environments › cf-deploy › secrets). Without them the deploy fails at its second step
("missing in environment cf-deploy: …") — before any build. Also: disconnect the Vercel project's Git integration (or
pause the project) so pushes to main no longer build on Vercel (its deploy-smoke workflow is gone; Vercel would wait for
a status that never comes).

## CF-DO-QUEUE (RELEASE-1, 2026-12-07 — owner: Option 2, later): remove the Durable Object revalidation queue

**Why:** Cloudflare does not generate version (preview) URLs for a Worker that implements a Durable Object ("Version
URLs are not generated for Workers that implement a Durable Object" — developers.cloudflare.com/workers/versions-and-
deployments/version-urls/). Ours is `DOQueueHandler` (`open-next.config.ts` `queue: doQueue`; `wrangler.jsonc`
`durable_objects` + migration v1). RELEASE-1 therefore stages each new version at 0 % and smokes it through the
`Cloudflare-Workers-Version-Overrides` header (cloudflare-deploy.yml, DEPLOY-GATE-1 G-3 / G-13). **Linked to
CF-404-REVALIDATE** (the background rebuild of `/404` fails on Cloudflare — the queue is what runs those rebuilds).
**The task:** decide with the owner whether to switch OpenNext's queue away from `doQueue` (e.g. the memory queue or a
Queues-based one) and delete the class with a `deleted_classes` migration; test revalidation (ISR, tags, `/404`)
on a non-production worker first. If done, preview URLs work again — keep the 0 % staging anyway unless the owner
decides otherwise. **Done when** the owner has decided, and (if removed) revalidation is verified and CF-404-REVALIDATE
is re-checked.

## CF-404-REVALIDATE (owner, 2026-12-07 — not tonight): the background rebuild of `/404` fails on Cloudflare

**Status:** logged. In the 30-minute production watch after the cutover (21:02–21:32 UTC, 2026-12-06), every ISR
rebuild of the prerendered `/404` page (internal request with `x-prerender-revalidate`) returned **500** — 44 times —
with "This promise was created by a request that has since ended, so it can never settle"; OpenNext then logged "The
revalidation for couragelibrary.in/404 has failed after 6 retries". Visitors are not affected (all 185 real not-found
responses were 404), but it wastes CPU and fills the error log. **Try:** the compatibility flag
`handle_cross_request_promise_resolution` in `wrangler.jsonc` (named by the error itself). **Do NOT deploy it before
Workers Paid is active** (the workers.dev address is production now and KV writes were at 50% of the Free daily limit).
Test it as an **unpromoted version with a preview URL** (`wrangler versions upload`), confirm the `/404` rebuild returns
200 in a tail, then promote in a normal release.
**RELEASE-1 finding (2026-12-07): the flag is NOT a fix — it is already on.** The workerd binary (1.20261201) lists
`handle_cross_request_promise_resolution` with default-on date 2024-10-14; `wrangler.jsonc` has compatibility_date
2026-12-01, so the flag is active and the error text above is that flag's own behaviour. Adding it changes nothing (and
`no_handle_…` would bring back the hang it prevents). Next: find which promise in the `/404` revalidation is created by
the original request (OpenNext queue / DO handler, or our not-found page's data loader) — a code fix, not config.
Still 6 × 500 on `/404` in the 15-minute watch after the EXPO-DAY deploy (05:15–05:30 UTC); no visitor impact.

## PROFILE-PUBLIC-SMOKE (owner, 2026-12-07): verify a public `/u/<username>` page

**Status:** logged. Profiles are opt-in (`user_profiles.profile_public`); no profile in production is public, so the
cutover smoke only showed that a private profile is a 404 and that `/settings/profile` holds the username. **With owner
approval** (it is a DB write): make one QA profile public, open `/u/<username>` anonymously (expect 200, `@username` and
the month joined, `noindex`), then set it back to private.

## LIVE-CERT-SIGNING-KEY (owner, 2026-12-07 — don't fix now): live-test certificates are signed with the built-in key

**Status:** logged. `LIVE_CERTIFICATE_SIGNING_KEY_V1` was never set in production (Vercel or Cloudflare), so
`services/live-test-certificate.service.ts` signs with its built-in fallback `COURAGE_LIVE_CERT_SIGNING_KEY_V1` — a
value in the source, so anyone with the code can forge a certificate. **Before certificates are relied on
(CNTS / recognition):** generate a real random key, put it with `wrangler secret put LIVE_CERTIFICATE_SIGNING_KEY_V1`,
decide what happens to certificates already issued under the fallback (re-issue, or keep the fallback as a verify-only
older key), and add a gate that fails when production runs on the fallback.

**Code check (ZEPTOMAIL-ENDPOINT chat, 2026-12-08, read only — no guard exists):**
- `config/features.ts:40-44` `isFeatureEnabled("LIVE_TESTS")` reads only `FEATURE_LIVE_TESTS`; nothing checks the
  signing key, so the flag turns on without it.
- `services/live-test-certificate.service.ts:26-28` `SIGNING_KEYS.v1 = process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1 ||
  "COURAGE_LIVE_CERT_SIGNING_KEY_V1"` — silent fallback to the constant; `generateSignature` (:57-65) also falls back
  to `v1` for an unknown key version. `generateSignature` has no caller in app code.
- The real signing path is the DB function `fn_generate_live_test_certificates` (called at :70-73), designed in
  migration 049 with the same constant **hard-coded in SQL** (`supabase/migrations/20260909000049_…sql:301`,
  `hmac(v_payload_hash, 'COURAGE_LIVE_CERT_SIGNING_KEY_V1', 'sha256')`). 049 is `SUPERSEDED_NOT_APPLIED`
  (migration 064 ledger line 89), so the new migration that brings live tests back must not take the key from the
  source either.
**Open item:** before `FEATURE_LIVE_TESTS=true`: refuse to sign (and the flag refuses to turn on) when the key is
unset or equals the constant; the signing key reaches the DB function from a secret, not SQL text; a gate with negative
controls.
**App side DONE (LIVE-CERT-KEY-GUARD, small-fixes-zepto, 2026-12-08 — release pending):** `config/live-cert-key.ts`
reads the key per call; missing / blank, < 32 chars or equal to the retired constant → `isFeatureEnabled("LIVE_TESTS")`
returns false with one masked `console.error` (env name + reason, never the value); `generateSignature` throws
`LIVE_CERT_KEY_MISSING` / `_TOO_SHORT` / `_RETIRED` / `_UNKNOWN_VERSION` — no fallback key, no fallback version. Gate
LIVE-CERT-KEY-GUARD (offline, 8 negative controls). **Still open:** the DB function's key (the migration that brings
live tests back must take it from a secret) and what happens to certificates issued under the old constant.

## CA-INGESTION-KEY (2026-12-08): put the current-affairs ingestion key on the Worker before the next CA sync

**Status:** logged. `app/api/admin/current-affairs/import/route.ts:14` reads `CURRENT_AFFAIRS_INGESTION_KEY`, else
`INGESTION_SERVICE_SECRET`; with neither on the Worker every machine import is refused (401). **Before the next CA
sync:** `npx wrangler secret put CURRENT_AFFAIRS_INGESTION_KEY` (the same value the sync sender uses). Note:
`services/current-affairs-production-sync.service.ts:131-137` reports the ingestion gateway "AVAILABLE" when only the
service-role key or a DB URL is set — that health line can be green while imports are refused. **Health line FIXED
(CA-INGEST-KEY-STATUS, small-fixes-zepto, 2026-12-08 — release pending):** with neither key set it reports
`ingestionGateway: "KEY_MISSING"` and overall `DEGRADED` (a warning); AVAILABLE only with one of the two route keys.
Still open: the Worker secret itself. **CA-7.5a (owner D6, 28 Dec 2026): the key stays UNSET on purpose.** The Bearer path stays closed (401), and health reports
`ingestionGateway: "NOT_USED"` as healthy (no longer KEY_MISSING / DEGRADED). Do not set the secret. See CA-BEARER-REMOVE.

## DISPATCH-160-RED (built on release-1, 2026-12-07 — release pending; closes on a green live dispatch): the live dispatch after migration 160

**Built (RELEASE-1, 2026-12-07):** verified live (read-only) first — all 5 functions `search_path=public, pg_temp`, no
EXECUTE for anon / authenticated / PUBLIC; the 4 B-service ones service_role only; `fn_mock_tests_publish_guard` has no
EXECUTE grant at all and is bound to `trg_mock_tests_publish_guard` on mock_tests. Allow-list entries + max 135 / 42 / 18
+ rule line; MOCK-SAFETY D-8 (+ 8 negative controls); ADMIN-QA-EXCLUDE AX-3 now "152 state + documented later raises";
SECDEF-RATCHET 7/7 live (read-only). Outline pins: `scripts/live/_b3-outlines.cjs` (B3 copy MIGRATED_FROM_EXAM 147 / 512 +
content hash pinned; other sources reported; whole table same before / after; self-test with the three negative
controls) used by B1 D-0, B2 M-0, SINGLE-SOURCE S-0 / S-7 (B3 nodes only on production) and E1 E-0. Those four gates write
inside rolled-back transactions, so they were NOT run locally (no DB writes before "release"); the shared query was run
read-only on production: B3 147 / 512, hash pinned, EXAM_INTAKE 12 / 115.

**Status:** logged 2026-12-07. Dispatch 47650304156 on f6531d4 (main, live) was red in two clusters; push run,
deploy-smoke and post-promotion smoke were green. Both clusters are gate pins, not app or data faults.

**Cluster 1 — SECDEF (security, blocks):** SECDEF-RATCHET SR-1 / SR-5, PUBLISH-CONFIRM-LIVE A-1, EXAM-LOGO-1-LIVE A-1.
Migration 160 added 5 SECURITY DEFINER functions without allow-list entries; the two A-1 checks compare the live
`prosecdef` count with `allowlist.json` `max.total`, so one allow-list change fixes all three. Proposed entries
(owner #54 review), all `client: []`, search_path `public, pg_temp` (as created):
- `fn_mock_section_counts(p_exam_id uuid, p_subject_ids uuid[])` — B-service (service_role only; counts per subject)
- `fn_mock_build_state(p_mock_test_id uuid)` — B-service (read-only build state)
- `fn_mock_build(p_mock_test_id uuid, p_plan jsonb)` — B-service (the only builder; row lock, all-or-nothing)
- `fn_mock_publish(p_mock_test_id uuid, p_plan jsonb, p_actor_id uuid, p_actor_email text)` — B-service (build + publish + audit)
- `fn_mock_tests_publish_guard()` — B-trigger (BEFORE trigger on mock_tests; no grant at all)
- `max`: total 130 → **135**, B-service 38 → **42**, B-trigger 17 → **18**; client_executable_callable, A and
  anon_or_public unchanged (no client grant). `fn_qf_guard_mock_question_version` was replaced in place (same class,
  same search_path) — no change. Plus one `rules` line "MOCK-SAFETY-1 (migration 160, owner GO 2026-12-06): …".

**Cluster 2 — outline pins (data drift, not a fault):** SYLLABUS-MAP-B1-LIVE D-0a, SYLLABUS-MAP-B2-LIVE M-0a / M-0b,
SINGLE-SOURCE-LIVE S-0a / S-7 / S-0b, EXAM-INTAKE-E1-LIVE E-0a. They pin the WHOLE master outline table to the B3 copy
(147 rows / 512 lines). Live (read-only, 2026-12-07): `MIGRATED_FROM_EXAM` **147 / 512 — unchanged**, plus
`EXAM_INTAKE` 12 / 115 = the owner's GD syllabus entry (5 Dec), legitimate data. Proposed fix (no data touched):
- the four `B3_OUTLINES` pins count only `where source = 'MIGRATED_FROM_EXAM'` (still exactly 147 / 512 — the B3 copy is
  still proven intact); the other sources are reported, not pinned;
- the "same hash before and after the run" checks stay on the WHOLE table (the gate leaves no trace);
- S-7 (master = legacy unit reader, the B3 equivalence proof) runs over the `MIGRATED_FROM_EXAM` nodes only — intake
  outlines were written to the master directly and have no legacy copy by design;
- negative controls: a missing B3 row, a changed B3 line, and an intake row mis-counted as B3 must each fail.
If the owner later edits a migrated outline through intake, its source changes and the B3 count drops → the gate fails
and asks for review, which is the wanted signal.

## LIVE-GREEN-1 (PRIORITY — right after AUTH-UX-1 closes, before any new UI phase): the nightly live run is red

**Status:** logged 2026-11-24 (owner). Step 1 (read-only history) done; no fix yet. The nightly `ci-gates` live run has
been red since 22 Nov and nobody was told (see NIGHTLY-ALERT-1).

- **Last green nightly:** 44852785211 on d54da39 (21 Nov). Dispatches 45207451871 / 45205186255 / 45192731692 /
  44959814213 ran without live jobs, so they prove nothing here.
- **Cluster A, first red 44968433798 on 475342d (22 Nov):** the range d54da39..475342d brought LANDING-1 (d53f632,
  ee48129, the new "/"), DOMAIN-CUTOVER-1 (3612e5a, legacy redirect map) and DOMAIN-CUTOVER-2 (c5c26a7, cron URLs).
  - UX2A-LIVE L-9, L-10, L-14, L-15b: all four check "/" (hero in the first flush, h1 / JSON-LD, the live counts,
    the signed-in "Go to dashboard"). L-9 / L-15b fail in 0.0 s, i.e. on markup. Likely cause: UX2A still pins the
    pre-LANDING-1 home page.
  - CA6-SEO-LIVE S-05 (sitemap lessons: published only, at the canonical path). Cause not yet read; suspects: the
    LANDING-1 / DOMAIN-CUTOVER-1 sitemap or redirect changes.
  - Also red that night: FLAGS-LIVE FL-2 (known FLAGS-LIVE-FLAKE-1) and ANON-SMOKE-LOCAL [GET] (once; green since).
- **Cluster B, first red 45093554555 on 3db0ace (23 Nov):** the range 475342d..3db0ace brought SITEMAP-CA-1, SEO-1,
  NAV-1 A + B (visitor header on every public page, student shell), EXAM-UX-1, RESULT-SEC-1, RESULT-UX-1 and FOOTER-1.
  - SMOKE-STUDENT-PAGES, SMOKE-STUDENT-MISTAKE-2/-3, SMOKE-ADMIN-PAGES-2/-3, SMOKE-ADMIN-HOME,
    SMOKE-STAFF-CONTENT: **one shared root cause**. Every one stops at the FIRST page, `/auth/login`, before any
    sign-in: the email field is visible (1 PASS) and the second check, the request pattern (no path > 3×, static
    > 10×, nothing open > 30 s), fails (fail-fast). An anonymous run of the same check against production (60be48f)
    passes: 47 requests, none repeated. Suspects: the NAV-1 header / FOOTER-1 footer on `/auth/login` on the CI
    local server (its env differs from production, e.g. the Turnstile / category reads).
  - JOURNEY E2E-08 (reload restores the exam answers). Suspect: EXAM-UX-1 (8bc87ad, the attempt screen).
  - UX2A-LIVE L-17 (every sitemap URL answers 200 on the local build). Suspects: SITEMAP-CA-1 / SEO-1.
- Unchanged on the AUTH-UX-1 dispatch 45270202994 (60be48f); its two new reds are handled in AUTH-UX-1 (SEC1D) and
  QA-SESSION-RACE.
- **Not one root cause overall:** cluster A is the new "/" (and S-05); cluster B is three causes, the seven smokes
  sharing one at `/auth/login`.
- **Next (step 2):** the CI gate logs hold summary lines only, so reproduce each locally on a production build:
  `signed-in-smoke.cjs … --all` up to the first page only (anonymous; no QA session needed for `/auth/login`), the
  UX2A / CA6-SEO checks, then E2E-08. Fix per cluster; a dispatch only when the fixes are in.
- **3a (built 2026-11-24, release pending): the 7 SMOKE-* + UX2A L-17 root cause.** Under self-hosted `next start` (the
  CI live server) the middleware's rewrite of /exams/<category> is routed a second time, and the middleware itself sees
  the INTERNAL path; the internal target was /category/<slug>, which SEO-1 308s to /exams/<slug> → /exams/<category>
  looped (Chrome stops at 20 hops: the header's prefetch of /exams/ssc = 21 requests on /auth/login; cold servers did not
  loop, so SMOKE-ADMIN-PAGES-1 passed). Measured locally: the loop persists with the 308 moved into the middleware;
  a header rule for the internal path leaks onto /exams/<slug> too. Fix (owner option 1): the internal route is
  /category-cache/<slug> (lib/exams/category-cache-route.ts — the rewrite, the cache refresh and the noindex share it);
  SEO-1's /category/<slug> 308 stays in next.config; a DIRECT /category-cache request gets X-Robots-Tag noindex from
  the middleware, the rewrite carries a request marker so `next start`'s second pass never does. Gates: CATEGORY-CACHE-1
  (offline, 15 negative controls), CATEGORY-ROUTE-LIVE (warm server; fails C-1/2/3/4/6 on the a241a9d build, 8/8 on the
  fix), LEGACY-REDIRECTS LR-2b (no legacy target under /category or /category-cache).

## LIVE-GREEN-1 3b (built 2026-11-24, release pending): the old-home gates, the landing honesty fixes, E2E-08, S-05

- UX2A L-9 / L-10 / L-14 / L-15b re-pointed to LANDING-1's "/" (rules kept). Two product gaps the kept rules found are
  fixed on the page: (L-14) every start action in the page body is "Go to dashboard" for a signed-in visitor (pre-paint
  auth-hint swap, no layout shift); (L-10) "/" claims current affairs only while ≥ 1 article is published (the same
  count inside the landing's bounded read; fails closed). FOOTER-BAND-CLAIM closed with always-true band copy.
- CA6-SEO S-05: hreflang is a lesson rule; the "/" + "/hi" pair must carry exactly en → / and hi → /hi (5 negative
  controls). JOURNEY E2E-08: the EXAM-UX-1 palette label "Question 1, …"; a missing cell fails with its own reason.
- LANDING1-PAGES (in the CI live pages job now): L-3 → the footer landmark, L-12 retired (FOOTER-1 successor); its
  L-10 found the footer logo link at 44 px on phones → 48 px tap target (owner-approved; logo still 28 px).
- Local (no QA sign-in): LANDING1-PAGES 37/37, UX2A 16/16 (L-14 skipped, proven in CI), CA6-SEO 8/8,
  CATEGORY-ROUTE-LIVE 10/10; L-14 and E2E-08 are proven by the release's live dispatch.

## READ-404-SWEEP (next phase after LIVE-GREEN-1): public routes where a read error becomes a 404 or an empty section

**Status:** sweep 2026-11-24 (read-only), owner: fix in the phase after LIVE-GREEN-1. Rule (LIVE-GREEN-1 3c): only a
genuinely missing row → 404; a read error / timeout THROWS (5xx; ISR keeps the last good page; unstable_cache stores
nothing) — `lib/data/read-error.ts` must(). A malformed id (Postgres 22P02) may stay a 404, but check the id format
BEFORE the read rather than treating every error as 404. **Done in 3c:** the four exam pages
(ExamKnowledgeCandidateService), the cached loaders loadMasterData (/learn, /hi/learn), getExamTopic (exam-topic page),
loadCourseData + isCourseLive (course pages); gates EXAM-READ-404, PUBLIC-READ-404.
- **BUG (error → 404):**
  - /learn/topics/[topicId] — lib/learn/topic.ts:34-35 (node read error ignored)
  - /articles/[slug] — services/learning/learning-resolver.service.ts:393 (`if (error) return null`), :411-413
    (NODE_LESSON fallback ignores error); body read try/catch :469-470 → lesson null (PARTIAL)
  - /current-affairs/[slug] — services/current-affairs.service.ts:420-421 (`error || !data` → null), catch :522-523;
    page revalidate 60 (the 404 can be stored by ISR)
  - /mock-tests/[id] — services/assessment.service.ts:1224-1226 (test read error ignored); sections :1229-1231 `|| []`
    (PARTIAL)
  - /mock-tests/[id]/leaderboard — assessment.service.ts:2410-2411
  - noindex, reachable anonymously: /institutes/[slug] + /batches/[batchId] (institute.service.ts:126-128, :184-186),
    /descriptive/[id] + /write (descriptive.service.ts:167-168), /community/[id] (community.service.ts:113-115),
    /flashcards/[id] + /review (flashcard.service.ts:142-143, :195-197)
  - flag-off today (a bug once the flag is on): /u/[username] (lib/profile/server.ts:25-32), /live-tests/[slug]
    (live-test-registration.service.ts:116-117), /courses/[slug] + /learn (content.service.ts ~325); /battles/[id]
    not traced
  - signed-in only: /descriptive/submissions/[id], /faculty/evaluations/[id] (descriptive.service.ts:297-306)
- **PARTIAL (error → silently empty section, page 200):** /current-affairs/date/[date] (current-affairs.service.ts
  :171-178, :224-231), /current-affairs/month/[month] (getMonthlyFeed ~:899, catch ~:938), the list hubs /articles,
  /current-affairs, /mock-tests (getHubData catch :741-750), the exam hub's mocks / exam note (exam-page-server.ts:23,
  :104) and course link (isCourseLive(...).catch(() => false), kept explicit in 3c), the lesson reader's course outline
  (course.service getCourseForReader .catch(() => null)), resolveLessonLinks (learning-resolver.service.ts ~:288-296:
  a failed node / image read drops a link).
- **Already right (the model):** loadPublicCategory (lib/exams/category-data.ts throws), loadTopicCanon
  (topic-canon.service.ts:16-27), the landing reads (explicit failed state).

## IDENTITY-GUARD-G07 — DONE 2026-12-02 (b3994d9, CLOSED by the owner)

**Done:** the refused-Google-account delete goes through ONE guarded app helper (`lib/auth/refused-google-delete.ts`: re-read
by id, QA identities refused, Google-only + < 2 min + no profile re-checked, fails closed, one `admin_audit_logs` row per
delete — `system:auth`, user id + reason + time, no personal data). G-07 allows exactly the script guard + this helper
(7 negative controls); G-09 unit tests; QA-IDENTITY-GUARD is in the CI offline list. Live dispatch 46795004944 all green.
**Was:** logged 2026-12-01 (owner). `node scripts/test_qa_identity_guard.cjs` fails **G-07** ("no direct
auth.admin.deleteUser outside the guard") at `lib/auth/google-new-user.ts:32`; the gate is NOT in the offline list, so CI
never saw it. **Work:** investigate why the Google new-user path deletes an auth user directly (and whether it can ever
reach a permanent QA identity), route it through `guardedDeleteUser` or record a justified exception, then add the
identity-guard gate to the CI offline list.

## ADMIN-QA-EXCLUDE (after LANDING-2): admin user counts exclude the QA test accounts

**Status:** logged 2026-12-01 (owner). Today no admin count excludes QA identities: the `/admin/users` cards (auth users,
profiles, completion %) count every account, the 4 permanent QA identities included, and
`AdminService.getAdminOverview().totalUsers` counts every profile (not shown anywhere yet). **Work:** both exclude the
QA domain (`isQaIdentity` / `QA_EMAIL_LIKE`, lib/qa/fixtures.ts) and the cards say "N test accounts excluded"; extend
QA-FLAGS-IDENTITY QF-4 (or a sibling gate) so every admin user count must apply the exclusion.
**Built 2026-12-03 (owner decisions a–c):** migration 152 `fn_admin_user_counts()` (SECURITY DEFINER, search_path
`public, pg_temp`, service_role only, counts only, QF-3 SQL rule); the `/admin/students` cards show real counts + "N test
accounts excluded" (null → "—", never unfiltered); `getAdminOverview().totalUsers` deleted. Gates: QF-7,
ADMIN-QA-EXCLUDE (offline), ADMIN-QA-EXCLUDE-LIVE (db shard).

## TYPES-GEN-DRIFT: the type generator's output changed under the pinned CLI 2.118.0

**Status:** logged 2026-12-03 (owner). Regenerating `types/database.ts` after migration 152 (the only schema change: one
function) also rewrote the format: `ComputedFields: never` on every table, `NonNullable<Json>` for NOT NULL json
columns, generated columns `never` in Insert / Update. The CLI is still the pinned 2.118.0, so the change comes from
the generator side. It surfaced 9 type errors (6 premium, 2 taxonomy, 1 exam-knowledge), fixed type-only in commit
TYPES-REGEN (no runtime change). **Rule:** a future regeneration that changes more than the migration's own objects goes
in a SEPARATE commit (format + type-only fixes), before the migration's commit — like TYPES-REGEN.

## OUTLINE-SOURCE-REF: record where a master outline came from (later; needs a migration)

**Status:** logged 2026-12-03 (owner, B3 copy).

**Why:** `taxonomy_node_outlines` and the `TAXONOMY_OUTLINE_SET` audit row keep only the lines and the `source`
(`MIGRATED_FROM_EXAM` / `MASTER_INTAKE` / `OWNER`), not WHICH exam version or intake file. The B3 copy's provenance
(every node from ssc-cgl PUBLISHED `ce6d9fd3…`) is therefore kept in the repo:
`docs/syllabus/provenance/syllabus-map-b3-copy-2026-12-03.json`.

**What:** a nullable `source_ref` (e.g. `exam_syllabus_version:<id>` / `syllabus_map_session:<id>`) on the table, passed
through `fn_taxonomy_outline_set` and written into the audit `new_value`; backfill the 147 B3 rows from the provenance
file. Migration + rollback + SECDEF / RLS gates as usual; B2's importer passes its session id.

## MUSTCOVER-FALLBACK-REMOVAL: the lesson prompt reads ONLY the master outline (one release after 153)

**Status:** logged 2026-12-03 (owner, single-source Step 0). Step 0 PASS 2026-12-04 (read-only: 147 master outlines,
512 lines, none empty; the unit-outline fallback finds the same 147 nodes, 0 nodes only there). **CLOSED 2026-12-05** (owner released it before the freeze): ef79720 on
main; push run 47484949310 + live dispatch 47484950471 fully green (SYLLABUS-MAP-B3-READER-LIVE 10/10, SMOKE-ADMIN-PAGES
1-3 incl. /admin/lessons/new); deploy-smoke + post-promotion smoke green; production runs ef79720. MUSTCOVER-HEADING follows it.

**Done (local):** `mustCoverFromUnits` deleted; `mustCoverFor` reads only `taxonomy_node_outlines` (no row → no MUST COVER
block; a failed read → the generator fails with DB_ERROR "The outline could not be loaded. Reload the page.", no prompt).
SYLLABUS-MAP-B3-READER-LIVE now checks every master node's prompt MUST COVER = its master lines (R-0 ≥ 147 rows, none
empty) with negative controls (read error → visible failure; no row → no block; altered / reordered line → caught); run
against the old service it fails setup, N-1 and N-2. INTAKE-ASSIST-1 L-01 pins the master-only reader + a negative control.
**Retired:** the one-time B3 copy script `scripts/content/syllabus-map-b3-copy-outlines.cjs` and its offline gate
SYLLABUS-MAP-B3-COPY (`scripts/test_syllabus_map_b3_copy.cjs`) — the copy is done (147 rows / 512 lines, 2026-12-03,
commit 2c25a04 and the B3 release); both are in git history.

**What:** delete `mustCoverFromUnits` (`services/lessons/lesson-authoring.service.ts`); `mustCoverFor` reads
`taxonomy_node_outlines` only. Retire SYLLABUS-MAP-B3-READER-LIVE's PRE/POST comparison (or reduce it to "the prompt's
MUST COVER lines = the master row"); update INTAKE-ASSIST-1 L-01 and the B3 copy script's reader name.

**Owner rule:** a FAILED master read must RAISE (a 5xx / a visible error on the generator), never silently return no MUST
COVER lines. Gate it: a negative control where the master read errors → the generator fails visibly (not a prompt
without MUST COVER); no row → no MUST COVER block (that node simply has no outline).

## MUSTCOVER-HEADING: the lesson prompt's MUST COVER heading still says "the exam syllabus outline"

**Status:** logged 2026-12-03 (owner, reader-switch Step 0). After the fallback removal, not before. **Done 2026-12-05**
(after MUSTCOVER-FALLBACK-REMOVAL ef79720): heading now "MUST COVER (the outline for this subtopic — teach every line, in
this order):"; L-01 pins the exact text; text-only (offline list + push run + prod-smoke, no dispatch).

**Why:** since the B3 reader switch the MUST COVER lines come from the node's ONE master outline
(`taxonomy_node_outlines`, decision #87 (a)), not from an exam's syllabus. The heading
(`MUST_COVER_HEADING` in `lib/prompts/lesson-prompt.ts`) still reads "the exam syllabus outline for this subtopic". It
was kept unchanged on purpose: the reader switch is gated on byte-identical prompts (SYLLABUS-MAP-B3-READER-LIVE).

**What:** reword it exam-neutrally (e.g. "MUST COVER (the outline for this subtopic — teach every line, in this
order):"); update the INTAKE-ASSIST-1 L-01 pin. A text-only change: offline list + push run + prod-smoke, no dispatch.
The live hard-stop gate retires with the fallback removal, so the two must not ship together.

## MOCK-SAFETY-1: mock creation and start are not guarded — BUILT (local, branch mock-safety-1; migration 160)

**Status:** built 2026-12-06 with SECTION-CARDS (owner "Build now"), local only: migration 160 not applied, not pushed.
One check (`fn_mock_section_counts`, `MockReadinessService`), one publish path (`fn_mock_publish` = build all-or-nothing
under a row lock + published + audit), new mocks are drafts, a start never builds and refuses a draft / incomplete mock,
totals from the sections, 0 negative stays 0, exam backstop on `mock_questions`. Gates MOCK-SAFETY, SECTION-CARDS,
MOCK-SECTION-PATTERN (reworked), MOCK-SAFETY-LIVE. Logged 2026-12-03 (owner, after SYSTEM-MAP-1):

**What (SYSTEM-MAP-1, gaps 5 and 6):**
- `createMockTestAction` (`app/(site)/admin/actions.ts:983`) writes `mock_tests` directly as **published on creation**,
  with **no audit row**, and silently creates `exam_cycles` / `exam_patterns` when they are missing (a fourth place that
  creates cycles, next to `/admin/exams/cycles`, the onboarding wizard and the intake's add-cycle action).
- **Possible bug (INFERRED, not reproduced):** starting a mock looks the test up with no status filter
  (`services/assessment.service.ts:1296–1300`); only the instructions page filters on published. A non-published test id
  may be startable directly by id. Confirm with a live gate (anon / student start of a DRAFT test id → refused) before
  any fix.
- `ensureMockTestQuestions` (`services/assessment.service.ts:1091`) fills `mock_sections` / `mock_questions` at the first
  student start; the admin never picks or reviews the questions. Possible extra bug (INFERRED): the `pattern_sections`
  read is not filtered by the template's pattern (`assessment.service.ts:1114–1117`).
- **Done when:** a mock is created as a draft, published through one audited function, a start refuses a non-published
  test, cycles / patterns are created only in one audited place; gated (offline pins + one live gate).
- **Note (owner, 2026-12-05, after ROW-LIMIT-FIX):** a failed question-pool read (`ensureMockTestQuestions` now throws a
  RowLimitError on a failed or cut-short read; its catch swallows it) must show the student a clear message and never
  start an empty mock.

## ADAPTIVE-ANALYTICS-BROKEN: two admin adaptive-analytics reads ask for columns that do not exist

**Status:** logged 2026-12-05 (owner, closing ROW-LIMIT-FIX). Fix or remove later.

**What:** `services/adaptive/adaptive-analytics.service.ts:424` (`.select("id, question_text, topic_id, difficulty")`)
and `:1040` (`.select("id, topic_id, question_text")`) read `questions` with columns that no longer exist; they return
42703 today (verified read-only), so the numbers built from them are empty. ROW-LIMIT-FIX lists both as REVIEWED (not
paged). **Done when:** each read is fixed (current columns, paged with `readAllRows`) or the feature is removed, and the
REVIEWED entries leave scripts/test_row_limit_fix.cjs.

## ADMIN-DRAFT-EXAMS — DONE 2026-12-05: draft exams in the admin setup pickers (pattern before go-live)

**Status:** CLOSED by the owner 2026-12-05 (be4edba). Built 2026-12-05 (owner: blocker in the GD steps — Mock Tests › Patterns › New pattern listed only SSC CGL).
**Cause:** the setup pages read `exams` with the signed-in client; the public policy shows active exams only, so draft
exams (SSC GD and 17 others) were missing, and a draft exam's patterns / sections / cycles showed "General Exam".
**Fix (code only):** Mock Tests › Patterns, Mock Tests › Sections and Exams › Cycles list every exam, drafts marked
"(Draft)" (service role, admin pages only, after the page guard; internal QA exams left out); rows resolve their exam by
`exam_id`; the pattern form label is "Exam"; createPatternAction / createScheduleAction check the exam exists (active or
draft). Exams have no separate archived state ("Archive" on the exams page = draft). Mock Tests (mock creation) and the
question import are unchanged (no draft exams there). Public reads keep `is_active = true`. Gate ADMIN-DRAFT-EXAMS
(scripts/test_admin_draft_exams.cjs) with 7 negative controls. The syllabus exam screen already listed drafts.
**Seen, not changed:** a deactivated pattern disappears from the patterns list → PATTERN-INACTIVE-LIST. Archived vs
draft → EXAM-ARCHIVED-STATUS.

## EXAM-ARCHIVED-STATUS: an archived exam is a separate state from a draft (not now)

**Status:** logged 2026-12-05 (owner, closing ADMIN-DRAFT-EXAMS). Not now.

**What:** exams have only `is_active`; "Archive" on the exams page (`archiveExamAction`) sets an exam back to draft, so
an archived exam appears in the admin setup pickers marked "(Draft)". **Done when:** exams carry a status (e.g. DRAFT /
ACTIVE / ARCHIVED, a migration), the Archive action sets ARCHIVED, the setup pickers list active + draft but not
archived, public reads stay active-only; gate ADMIN-DRAFT-EXAMS extended (archived exam absent) with negative controls.

## MOCK-SECTION-PATTERN: a mock takes every pattern's sections — FIXED (local, owner decision #91)

**Status:** fixed 2026-12-06 (code only, waiting for release). `ensureMockTestQuestions` read `pattern_sections` with no
pattern filter, so a NEW SSC CGL mock would have taken SSC GD's five sections too (Hindi included; weekday sectionals one
section per pattern). Read-only: all 8 mocks were already built, no GD question in any mock; all 8 templates have a CGL
pattern. No job creates mocks automatically (Vercel cron = finalize-attempts only; scheduled workflows = payments + the
nightly CI); a mock is built when a student first opens a mock an admin created. Now: only the template's pattern's
sections; no pattern / failed read → nothing built. Gate MOCK-SECTION-PATTERN 11/11 (negative controls N-1, N-2).
**MOCK-SAFETY-1 (2026-12-06):** the lazy builder is gone; the rule lives in `lib/mocks/mock-plan.ts` (planMockSections)
and `fn_mock_build` re-checks every section against the mock's own pattern. The gate now tests those (13/13).

## EXAM-QUESTION-LINK-1: every question belongs to ONE exam — Step 1 BUILT (local, owner decision #91)

**Status:** Step 1 built 2026-12-06 (code + migrations 158 / 159, NOT applied; no data written). Waits for the owner's
"go" (verified backup, CI idle) before 158 + the backfill, and for a verified backfill before 159.

**Model:** `questions.exam_id` (uuid, FK exams ON DELETE RESTRICT, indexed). 158 adds it NULLABLE, adds the trigger
QUESTION_EXAM_IMMUTABLE (editing never changes the exam; NULL → exam allowed once, for the backfill) and replaces
`fn_import_question_drafts`: the exam is required (QF_EXAM_REQUIRED), must exist (QF_EXAM_INVALID), may be a draft,
and an internal exam only takes QA_FIXTURE topics (QF_EXAM_INTERNAL); it writes `exam_id` and no longer writes
`exam_question_mappings` (the table stays, empty; no code reads it). 159 = SET NOT NULL (preflight: no question without
an exam) + `fn_exam_syllabus_read_model` counts by `q.exam_id`. Rollbacks 159 → 158 (158 refuses while 159 is applied
or once a question was created after the apply).

**Backfill** (`scripts/db/backfill-question-exam.cjs`): GD_PYQ_SOURCE 682 → SSC GD; CGL_LEGACY_AUG 103 → SSC CGL;
CGL_NO_EVIDENCE 10 (archived) → SSC CGL, audit note "no_evidence_default". Production dry run (read-only, pre-158):
682 / 103 / 10 → ssc-cgl 113, ssc-gd-constable 682, total 795. Any other count → REFUSED.

**Writers:** AI import + Generate tab (exam required), manual create (exam picker; refused without it), CSV / bulk (every
row needs its exam column), `content-import-1.cjs --exam=` (required), `_qa-course.cjs` + fixtures (the QA exam).
**Readers by exam:** section counts, mock pool, practice, adaptive (session + remediation + fallback), syllabus read model,
readiness, content health, review queue, exam topic page. **Site-wide:** landing totals. **By topic (unchanged):** Mistake
Vault, Learn more, mistake drills, Memory Lock, topic analytics.

**Duplicates (owner, 2026-12-06):** the check stays GLOBAL (same topic + stem in any exam → refused); the message names the
exam that already has the question (QF_DUPLICATE "... (already in exam: <title>)"; G5 the same; "no exam yet" before the
backfill).

**Gates:** EXAM-QUESTION-LINK 23/23 (negative controls N-1..N-7; W-6 QA exam + non-QA topic refused; W-7 duplicate global
+ names the exam); EXAM-QUESTION-LINK-LOCAL 9/9 on LOCAL-PG (L-8 / L-9 = the same two, run for real; full cycle:
dry run → 159 refused before the backfill → backfill → 159 → rollbacks); MOCK-SECTION-PATTERN 13/13 (M-8: a GD mock
never draws a CGL question); QF1-OFFLINE, F2-PRACTICE, F4-RESULT, STUDIO-P2 updated. At apply time (with "go"): the live
gates of `fn_import_question_drafts` (`test_qf1_db.cjs` and the `_qa-course` gates), then types regenerated.

**Apply sequence (owner, 2026-12-06; each step only after "go", stop at the first failure, rollback only with approval):**
TLS + resilient backup → 158 + `test_qf1_db` + QA-course live gates → backfill --apply (113 / 682 / 795, 0 without exam)
→ release 0f58bde+ → 159 → types regenerated + committed → release. No question imports / manual creates between 158 and 159.

## FEEDBACK-1-LIVE-FLAKE: the gate threw once in a live dispatch (SPEED-RULES-1 flaky gate; security shard)

**Status:** logged 2026-12-06. Dispatch 47630500382 (f9a80d9, security shard): FEEDBACK-1-LIVE passed 6 checks, then
threw before FB-7 (one fail line "FEEDBACK-1-LIVE ran"; the CI log shows summary lines only, so no error class). The same
gate passed 7/7 run locally against production right after, and in the next dispatch 47637690702 (e70f9ac). FB-7 rolls
back migration 156 (DROP TABLE) inside its transaction; a lock or statement timeout while the db shard runs in parallel
is the likely cause (not proven). To do: print the error class and first stack line on the "ran" failure (CI-FLAKE-1
token) so the next occurrence names its cause; then decide whether FB-7 needs a lock_timeout retry.
**2nd occurrence 2026-12-08:** dispatch 48016457934 (621c7ad, ADMIN-SHELL release, security shard). Same signature:
passed 6 lines, then 1 fail line, exit 1, after 39 s. Every other gate in all shards was green. The release touched nav
markup only, not the feedback path.

## PRACTICE-LESSON-EXAM-SCOPE: lesson practice uses the student's target exam (do not build yet)

**Status:** logged 2026-12-06 (owner). Lesson and topic pages offer practice across ALL public exams (scope
"PUBLIC_EXAMS", EXAM-QUESTION-LINK-1). Fine while one exam is public; once more than one exam is public, lesson practice
must use the student's target exam instead.

## BATTLES-EXAM-SCOPE: battle questions by exam (before battles turn on; do not build yet)

**Status:** logged 2026-12-06 (owner). Battles are quarantined (TYPES-1:C-BATTLE, BATTLES flag off).
`fn_find_or_create_battle_room` has no exam, so battle question draws are not exam-scoped. Needs an exam on the room
(and the draw filtered by it) before the BATTLES flag is turned on.

## QUESTION-MOVE-EXAM: move a question to another exam (do not build yet)

**Status:** logged 2026-12-06 (owner). `questions.exam_id` is immutable once set (trigger QUESTION_EXAM_IMMUTABLE,
migration 158). A deliberate, audited admin "move to exam" path is a separate change (its own function + gate).

## QUESTION-EDIT-PAPER-SOURCE: an edited past paper does not reach `question_sources` (logged by QUESTION-EDIT-FIX)

**Status:** logged 2026-12-16, not started; needs a function-only migration. Found while reading the edit path, older than
QUESTION-EDIT-FIX (since QF-1). `fn_update_question_draft` and `fn_create_question_revision` write the past paper (exam,
year) to `question_version_authoring.authoring_metadata` only; `question_sources` is written at import and never again. The
Bank reads `question_sources`, so after changing the past paper's exam or year it still shows the old one, and the next
save from the Bank sends the old one back. Wording, options, key and explanation are not affected.

## SELECTION-PUBLISH-1: publish a draft selection process from the admin (next small release) — Step 0

**Status:** Step 0 reported 2026-12-06 (owner: add to the next small release). No code yet.

**Today:** Pattern from AI saves the selection process as DRAFT rows in `exam_selection_stages` (via
`fn_selection_stages_save_draft`). SSC GD 2026: 4 DRAFT stages (PET, PST, DME/RME, DV; all qualifying; no CBT stage — the
CBE is the pattern itself). The DB already has `fn_selection_stages_publish(exam, cycle, actor)` (migration 138: archives
the previous PUBLISHED set, publishes the drafts, audited, service_role only) and `_discard_draft`. The only caller is
Syllabus › Map (`publishStages`, needs an imported EXAM_MAP session) → Pattern-from-AI drafts have no publish button.
Students read no selection stages today (the exam page uses the SELECTION_PROCESS knowledge module); PUBLISHED rows are
read only by the admin syllabus screen (stage list). RLS: anon/authenticated see PUBLISHED only.

**Proposal:** Mock Tests › Patterns → a "Selection process" panel per exam cycle: stage list + status (Draft / Published),
Publish (confirm dialog lists the stages; replaces any published set) and Discard draft. Server action: `guardAdminAction()`
first (admin only, staff refused — same as Syllabus › Map publish), exam + cycle resolved on the server from the pattern,
then the existing RPC; errors shown, never a silent success; revalidates Patterns + the admin syllabus screen. No
migration, no DB function change (live gate `scripts/live/test_syllabus_map_b1.cjs` covers the function and stays green).
**Gate (offline):** guard before the RPC; staff refused; ids from the server not the client; failed RPC → visible error;
no draft → "Nothing to publish"; nothing student-facing changes; negative controls for each. Release = code only.

## PATTERN-INACTIVE-LIST: a deactivated pattern disappears from Mock Tests › Patterns — CLOSED

**Closed 2026-12-06:** live 66a11d7; the owner confirmed the signed-in Patterns list shows both patterns.
**Follow-up PATTERN-SECTION-COUNT (2026-12-06):** every pattern card showed "5 sections" = the row count of the legacy
`subjects` table (read-only: CGL 4 sections, GD 5). The card now counts that pattern's own `pattern_sections` rows (a
failed read throws); also used by the delete confirmation. Gate PATTERN-INACTIVE-LIST C-1/C-2, negative control N-7. No
section data changed.

**Status:** logged 2026-12-05 (owner); **fixed 2026-12-06 (URGENT, owner blocked)**. After Pattern from AI created the SSC GD
2026 pattern (inactive, draft exam), Patterns showed ALL 0 / "No patterns yet". Read-only counts: CGL 1 pattern (active, 4
sections) intact; GD 1 pattern (inactive, 5 sections, 4 DRAFT selection stages) present; data untouched. Fix:
`getAdminPatterns` and `getAdminSections` read with the service role (admin pages only, each after `requireAdminPage`);
a failed read throws → the admin error page, never "No patterns yet" or the subjects fallback; Mock Tests (mock
creation) filters to active patterns; the toggle also revalidates Sections, exam pages and the "learn" tag. Gate
PATTERN-INACTIVE-LIST (`scripts/test_pattern_inactive_list.cjs`, negative controls N-1…N-6).

**What:** the patterns list has ACTIVE / INACTIVE filters and an Activate toggle, but `getAdminPatterns` reads with the
signed-in client and the public policy on `exam_patterns` is `is_active = true`, so an inactive pattern is never
returned: deactivating a pattern removes it from the list and it cannot be re-activated there. **Done when:** the admin
list reads every pattern (service role, admin page only, after the guard), INACTIVE shows the deactivated ones, mock
creation still offers active patterns only; gated with a negative control.

## PATTERN-INTAKE-1: "Pattern from AI" — Step 0 (read-only, 2026-12-05)

**Status:** Step 0 reported 2026-12-05; no code. Owner flow: Mock Tests › Patterns → exam (+ cycle) → Generate prompt →
paste JSON → check → review → create pattern(s) + sections in one action. AI untrusted; owner reviews every number.

**Existing store (reused, no new table):** `exam_patterns` (one per cycle + `tier_name`, UNIQUE; totals, duration,
`negative_marking_type` fixed / fractional / none + value, `passing_marks`, `is_active`); `pattern_sections` (pattern,
`subject_id` → canonical SUBJECT node, name, order UNIQUE per pattern, questions, marks per question, negative mark,
optional section duration, `is_optional` — unused anywhere in code today); `exam_selection_stages` (migration 138:
CBT / WRITTEN / TYPING / SKILL / PET / PST / MEDICAL / DV / INTERVIEW / OTHER, QUALIFYING / MERIT, DRAFT → PUBLISHED via
the audited `fn_selection_stages_save_draft` / `_publish`; no app caller yet; exam-map-contract.ts already validates the
same stage shape); `prompt_templates` (types SYLLABUS / LESSON / QUESTION / TRANSLATE_HI / EXAM_NOTE; adding PATTERN =
CHECK change + `fn_prompt_template_problems` + lib/prompts/template.ts placeholders).

**Gaps found:** no DB rule ties section sums to pattern totals; `createPatternAction` ignores the form's "active"
checkbox (always active) and fills blanks with 100 / 200 / 60 / 0.5; the New pattern form hard-codes 100 / 200 / 60 /
0.5 / "Tier 1 (CBE)" (looks like CGL's values); no "choose one" field (`is_optional` is a boolean, cannot say WHICH
sections are alternatives).

**Proposal:** contract `pattern-intake` v1 (stages → sections with existing master SUBJECT names, optional
`choice_group`, selection stages, source, uncertain flags); pure checker (sums incl. one section per choice group,
unknown subject refused, ranges, duplicates); stateless review (no stored session; the server re-checks on create);
one audited function creates the INACTIVE pattern(s) + sections (+ DRAFT selection stages) in one transaction; existing
tier → refused (edit by hand) in v1. **Migration needed** (1): `pattern_sections.choice_group`, PATTERN template type +
seeded v1, the create function. Phases: P0 form pre-fill fix (code only, small, any time) · P1 migration + contract +
gates · P2 screens · then SECTION-CHOICE-GROUP runtime (mocks) before GD mocks.

## OFFICIAL-SECTION-NAMES-1 — DONE 2026-12-06 (fba5879, audited PASS by the owner): students see the exam's official section names

**Status:** owner rule 2026-12-06; Step 0 done; code built locally on branch `official-section-names` (no migration).
Students see `pattern_sections.section_name` (e.g. SSC GD "Elementary Mathematics") wherever the exam context is shown;
the section stays linked to the master subject (`subject_id`, e.g. "Quantitative Aptitude"), so lessons and questions stay
shared. Master names stay in admin and on the shared /learn pages. Gate OFFICIAL-SECTION-NAMES (offline, 8 negative
controls). PATTERN-INTAKE-SUBJECT-MATCH ("Did you mean…?" + link an unknown subject to a master subject, the pasted
name kept as the official name) is part of it.

- **Rule for syllabus / course titles:** a syllabus SECTION title is switched only when it is exactly the master name
  of one of the exam's ACTIVE pattern sections (an intake-built syllabus copies the master name); a hand-written
  official title is kept. SSC CGL: every section name = its master name → nothing changes (checked read-only on the
  project 2026-12-06).
- **Already official before this change:** the exam page "At a glance", Practice, the mock / live-test player and
  results (`mock_sections.section_name` is copied from the pattern when a mock is built — a mock built BEFORE a rename
  keeps the old name).
- **Not exam-scoped (master names, unchanged):** Mistake Vault, Performance, /learn without `?course=`.

## SUBJECT-NAME-SWEEP-FINDINGS (found in the OFFICIAL-SECTION-NAMES-1 Step 0, 2026-12-06)

**Priority (owner, 2026-12-06):** the two student-facing bugs — **Performance subject breakdown empty** and **Mistake
Vault subject filter reading the old `subjects` table** — go RIGHT AFTER SECTION-CHOICE-GROUP + MOCK-SAFETY-1, and
**before any SSC GD mocks**. The other findings below stay log-only.

- **Live tests:** `services/live-test-runner.service.ts:184` and `services/live-test-foundation.service.ts:210` select
  `mock_sections.name` / `sequence_order` / `total_questions`, which do not exist (the column is `section_name`): the
  live-test section list comes back empty.
- **Performance:** `services/candidate-intelligence.service.ts:358-363` selects `mock_sections.name, total_marks` and
  `mock_questions.section_id` (do not exist; quarantined TYPES-1:C-CANDIDATE-INTEL) → the subject / section breakdown
  is empty.
- **Mistake Vault filter:** `services/mistake.service.ts:1768` lists subjects from the legacy `subjects` table while the
  vault stores master node ids → the subject filter probably matches nothing.
- **Mock build:** `services/assessment.service.ts:1115` reads `pattern_sections` with no `pattern_id` filter (every
  pattern's sections, then filtered in code) — check with MOCK-SAFETY-1.
- **Admin Sections → Questions link** passes the section NAME as `?section=`, which the question form uses as a topic id
  (pre-existing; does nothing useful).

## SECTION-CHOICE-GROUP: either-or sections in a pattern (SSC GD English OR Hindi) — before GD mocks

**Status:** logged 2026-12-05 (owner). **Must be done before SSC GD mocks are built.**

**What:** in SSC GD the English and Hindi sections are alternatives: the candidate picks one. Today a pattern has no
"choose one of" group: sections are listed and their totals shown, but nothing marks two sections as alternatives, and
a mock would include both. **Done when:** the pattern can mark an either-or group (e.g. English | Hindi), the exam
screen shows it, totals count one section of the group, and mock creation / start asks the candidate for the choice and
draws questions only for the chosen section; gated with negative controls.
**Owner decisions (2026-12-06, Step 0 accepted):** (1) a mock is allowed when every normal section and ≥ 1 alternative
per group are full; an empty alternative shows "not available yet" and cannot be chosen. (2) One ranking across a
group's alternatives. (3) Build at publish time (all-or-nothing, one transaction with a lock); a start never builds.
**Next after MOCK-SAFETY-1 closes.**
**Built 2026-12-08 (branch section-choice-group, NOT applied, NOT released):** migration 161 (mock_sections.choice_group
copied by fn_mock_build for a group the plan holds >= 2 members of; equal members or MOCK_GROUP_UNEQUAL; an empty
alternative listed empty; totals = normal + one member; build state group-aware; test_attempts.chosen_section_ids set once
at insert, CHOICE_LOCKED after; fn_attempt_answer_writable refuses answers outside the taken sections; a pattern's groups
locked once a mock is published; audited setter). App: choice asked at every start (last choice preselected), player /
scoring / review / Mistake Vault on the taken sections only (lib/mocks/choice.ts), one ranking per mock, admin field in
Mock Tests › Sections, syllabus exam screen + public exam table show "English or Hindi", exam-intake sums 80 / 160.
Gates: SECTION-CHOICE-GROUP (offline), SECTION-CHOICE-GROUP-LIVE (db shard). **Release order:** apply 161 → regenerate
types (`npm run db:types`, compare with the hand edit) → push (TYPES1-CLOSE X-1 reads the new columns live).

## MOCK-MEDIUM: the paper's language (English / Hindi) — BUILT locally 2026-12-09 (migration 163 NOT applied)

**Status:** Step 0 accepted 2026-12-09 (owner: Q1 A one mock per medium; Q2 A LANGUAGE subjects exempt; Q3 A preselect =
the latest attempt's medium on the exam, else `language_preference`; Q4 A ranking per mock; Q5 A English Comprehension
draws regardless; Q6 A Hindi.csv flow; Q7 A no question reused across mocks). Built on branch `mock-medium` (worktree),
committed locally. Migration `20261209000163_mock_medium.sql` + `docs/database/rollback/163_rollback.sql`: `mock_tests.medium`
(en / hi / NULL), INVOKER rules `fn_mock_medium_fits` / `fn_mock_question_used_elsewhere`, the mock's own counter
`fn_mock_eligible_counts`, fn_mock_build (161 + 3 edits) and the 160 guard (+ MOCK_MEDIUM_MISMATCH) replaced in place,
MEDIUM_LOCKED trigger; no new SECURITY DEFINER. App: admin medium field (optional, default none), readiness on the mock's
own pool, exam page medium filter (Q3), instructions label. Hindi.csv mapped to subject "Hindi" (topics by exact name only —
none mapped yet: the 12 topic names are only in the DB); `content-import-1.cjs --draft-only` (not run).
Gates: MOCK-MEDIUM (offline), MOCK-MEDIUM-LIVE (db shard; NOT run yet). **Release order:** backup + TLS → dry-run 163 →
MOCK-MEDIUM-LIVE `--pre` → apply 163 → MOCK-MEDIUM-LIVE, MOCK-SAFETY-LIVE, SECTION-CHOICE-GROUP-LIVE, EXAM-INTAKE-E2-LIVE →
regenerate types (compare with the hand edit) → push; a live dispatch (DB change).
**Follow-ups:** the /mock-tests dashboard has no medium filter (exam page only); the exam page reads the medium with the
admin client (narrow: published static ids already listed) — a narrow public DEFINER read would follow the PAY-1 B2b
convention; Q7 excludes dynamic (per-student) mocks and also applies to the NULL group (new CGL mocks never reuse).

**Decided (owner, #92, 2026-12-06):** separate questions per language — no question carries en + hi versions.

**What:** an SSC GD paper is taken in one medium (English or Hindi) for the non-language sections. The bank records a
question's language (read-only, 2026-12-06: 424 questions `hi`, 258 `en` on GD), but a mock has no medium and nothing
filters by it. **Done when:** the Step 0 is accepted, the mock / start carry the medium, and a GD mock's non-language
sections draw only questions in the chosen medium; gated with negative controls.

## EXAM-QUESTION-LINK-1: questions are not tied to an exam (log only — after the syllabus work)

**Status:** logged 2026-12-03 (owner, after SYSTEM-MAP-1). Do not fix now.

**What (SYSTEM-MAP-1, gap 4):** `exam_question_mappings` has 0 rows; manual entry never sets it, the import function sets
it only when a batch names a target exam. Questions link to the master only (`questions.canonical_topic_id`, TOPIC level;
`subtopic_id`). Mock auto-fill (`ensureMockTestQuestions`, `services/assessment.service.ts:1091`) takes the earliest
published questions per subject with **no exam filter**. Harmless while ssc-cgl is the only active exam; once a second
exam (SSC GD) has mocks, a GD mock can draw CGL-only questions.
- **Decide first:** is an exam's question pool = questions on its mapped master nodes (derived from the PUBLISHED syllabus,
  no extra table), or explicit `exam_question_mappings` rows? Then filter mock auto-fill by it; gate that a GD mock never
  draws a question outside GD's mapped nodes.

## EXAM-INTAKE-1: the syllabus is added exam by exam, one paste per subject (owner option (A), 2026-12-04)

**Status:** **E1 CLOSED 2026-12-04.** Migration 154 applied (backup pre-154-apply-2026-12-04T03-27-11-resilient, verified
100%; ledger row), the 14 post-apply gates green locally, types regenerated (b26f87c), pushed to main, deploy + post-promotion
smoke green, live dispatch 47262048674 fully green (EXAM-INTAKE-E1-LIVE 32/32, CA6-SEO-LIVE 8/8, B3-READER 147/147, SEC1C
29/29, LOGO-UX1-E2E pass). Outlines 147 / 512 unchanged; SSC CGL course unchanged (anonymous: 200, "16 lessons ready · 9 of
59 topics have lessons"). Note: EXAM-INTAKE-E1-LIVE took 201 s in CI against its 240 s cap (30 s locally) — re-measure on
the next nightly before deciding on its cap (never raise to hide a slow gate). Next: E2 Step 0 report. Phases: E1 → E2 (screens 2–4 per mockup v2) → E3 (nav
cleanup) → E4 (SSC GD: its old LEGACY_MIGRATION draft is archived with fn_syllabus_archive_version, audited, when GD starts
in the new flow — never published).

**Owner decisions in E1:** outline source `EXAM_INTAKE`; an exam shows ONLY its explicitly mapped nodes (+ their CONCEPT
children) — a TOPIC mapping no longer pulls in its subtopics; topics without subtopics are not blocked (the unit maps the
topic itself). SSC CGL maps 147 SUBTOPIC / 0 TOPIC, so its course is unchanged (gate E-12a).

**Found while building E1 (fixed in 154):** anon reads `exam_syllabus_canonical_mappings` through a column list; the new
`position` column needs `GRANT SELECT (position) TO anon`, or the public course outline fails for signed-out visitors
(42501). Gate E-1g + negative control V4.

**E2 items — MUST be fixed in E2, not later (owner, 2026-12-04). TS readers that still match exams by ancestor / descendant, not explicit mappings:**
- `services/learning/exam-topic.service.ts` (the exam's units that map the node, an ancestor OR a descendant);
- `services/learning/master-lesson.service.ts` ("exams whose PUBLISHED syllabus covers this node … at an ancestor or a
  descendant");
- check `lib/syllabus/published-topic-exams.ts` (by topic_id) and `services/learning/coverage.service.ts` against the
  explicit-only rule. Under the rule a lesson page may list an exam whose course does not show that lesson.
- the course outline orders by the exam (paper, section, unit, position) only where positions exist (EXAM_INTAKE imports).

## SYLLABUS-NAV-START-INTAKE: the admin "Start intake" menu item still points to the closed v3 intake

**Status:** logged 2026-12-03 (owner, after SYLLABUS-V3-CLOSE b307e4e). **Interim done 2026-12-03 (EXAM-INTAKE-1 Step 0, owner):** the action reads "Syllabus import (being rebuilt)" and the closed notice says "Syllabus import is being rebuilt — exam by exam, one subject at a time", with no link to Master & exam maps or file types. The final entry point comes with EXAM-INTAKE-1.

**What:** `lib/admin/nav.ts` keeps `{ label: "Start intake", href: "/admin/syllabus/intake" }`, which now lands on the
closed notice. Rename / re-point it to Master & exam maps (`/admin/syllabus/map`) and update the gate that pins it
(`scripts/test_ca2_intake.cjs` S-01, plus any nav inventory gate) in the same change.

## SYLLABUS-V3-ERRORS: one clear size error in the (closed) v3 intake validator

**Status:** logged 2026-12-03 (owner, SYLLABUS-INTAKE-LIMIT Step 0). Not urgent: new v3 intakes are closed (SYLLABUS-V3-CLOSE).

**Bug:** `lib/syllabus/intake-contract.ts:305–306` reports TOO_MANY_ITEMS on EVERY node after the 1,000th item (the
"report once" test `items.length === INTAKE_MAX_ITEMS` stays true because nothing is pushed after the cap), until the
100-error cap. Outline lines after the cap are dropped without an error (`:371`). Seven oversize outlines give seven
separate "At most 30 entries".

**Fix (code only; do NOT raise the cap — owner):**
- a pre-pass counts nodes and outline lines; ONE `TOO_MANY_ITEMS` at `$` with the totals per level and the limit, naming
  Master & exam maps for a full exam;
- ONE grouped error for oversize outlines (each path + its line count);
- no silent drop at `:371` (the same summary error covers it).

**Tests:** 1,001 items → exactly one TOO_MANY_ITEMS at `$` with the totals; 2,900 items → still one, no per-node errors,
no TOO_MANY_ERRORS; exactly 1,000 → passes; 7 oversize outlines → one grouped error naming all 7 paths; a line past the
cap is reported, not dropped; mutation: restoring the old `=== INTAKE_MAX_ITEMS` test fails the gate.

## ROW-LIMIT-SWEEP: reads that can exceed 1,000 rows without paging

**Status:** logged 2026-12-03 (owner). **Confirmed real:** the owner reports the Supabase Data API **Max rows = 1000**
(do NOT change the setting). **Scheduled right after SYLLABUS-MAP-1 B3, before B4** (owner, 2026-12-03).

**Why:** a Supabase API read returns at most "Max rows" rows (1,000 by default) and says nothing when it cuts. A read
without `.range()` paging over a table that can grow past that shows a silently partial list.

**Start with:** `services/syllabus/intake.service.ts:183` (all items of an intake) and the master-tree read on the same
page (`canonical_taxonomy_nodes`, all active levels); the v3 create's master-tree + alias reads; then every admin and
candidate read without `.range()` / `.limit()` over a table that can pass 1,000 rows.

**Done when:** a list of each such read (file:line, table, today's row count, risk) and, per read, paging or a stated
bound; a gate that fails on a new unpaged read of a listed table.

**Step 0 findings 2026-12-05 (read-only: code sweep + exact row counts in one READ ONLY transaction; nothing changed):**
- Runtime code (app / lib / services / components) has ~1,500 `.from()` / `.rpc()` sites; **528 list reads carry no
  `.range` / `.limit` / `.single`**. Most are bounded in practice by a per-user / per-attempt / per-exam filter on small
  tables. The only paging helper is `lib/supabase/page-all.ts` (`pageAll`, 1,000-row pages, `truncated` flag), used by
  exam-intake, exam-topic and exam-membership only.
- Row counts today: question_options 3,176 · admin_audit_logs 2,555 · questions / question_versions / question_version_authoring
  795 · question_answers 794 · syllabus_intake_items 723 · question_sources 682 · attempt_answers 459 · mock_questions
  350; everything else < 300 (canonical_taxonomy_nodes 214, aliases < 100).
- **HIGH (whole-table read of a table at 795 → silently cut at 1,000 questions, ~200 rows away):**
  - `services/admin.service.ts:1250` getAdminQuestionsWithHierarchy — `questions` (all, with embeds), no paging → the
    /admin/questions list (and line 1437's caller) would silently miss questions past 1,000.
  - `services/exam-knowledge/exam-knowledge-importer.service.ts:146` — `questions.select('id')` builds the import's
    question allow-list → past 1,000 valid question references would be refused as unknown.
  - `services/adaptive/adaptive-analytics.service.ts:424, 1040` (+ 1134) — all `questions` for admin adaptive analytics
    → silently partial numbers. Also `canonical-curriculum-blueprint` / `curriculum-coverage` full reads (no importer
    found — possibly dead code; confirm before touching).
- **MEDIUM (bounded by one parent, but the parent can approach 1,000):** `services/syllabus/intake.service.ts:189`
  `syllabus_intake_items` of ONE session (723 rows in all sessions today; one payload may hold up to 1,000) and
  `services/syllabus/map-intake.service.ts:202` `syllabus_map_items` (same shape) → page both with `pageAll`.
- **LOW today (small master tables, whole-table reads; would cut only at 1,000 nodes / aliases):** master tree
  `canonical_taxonomy_nodes` (214) at intake.service.ts:102 / 192, map-intake.service.ts:115, taxonomy.service.ts:175,
  lesson-authoring.service.ts:60, coverage.service.ts:65, publish-impact.ts:55, admin.service.ts:1297-1298; aliases with
  no filter at intake.service.ts:103 (v3 create, closed: INTAKE_NEW_CLOSED), map-intake.service.ts:116,
  taxonomy.service.ts:453. Cheap to page with `pageAll` now (the exam-intake path already does).
- Not a risk: per-row reads (question_options by version, attempt_answers by attempt, mock_questions by mock, etc.) and
  `.in(ids)` reads whose id lists come from an already-bounded read; `bounded()` in the landing / expo code is a timeout
  wrapper, not a row bound.
- **Proposed fix (separate release, owner decides):** (1) page the 3 HIGH reads with `pageAll` (fail visibly on
  `truncated`); (2) the 2 MEDIUM item reads; (3) the LOW master-tree / alias reads; (4) gate ROW-LIMIT-1: an offline
  scan that fails on a new `.from("<listed table>").select(` without `.range` / `.limit` / `.single` / `.maybeSingle` /
  `pageAll`, with an allow-list for the reviewed per-row reads, + negative controls.

**Fix 2026-12-05 (ROW-LIMIT-FIX, code only) — CLOSED by the owner 2026-12-05 (f2debeb):**
- `lib/supabase/page-all.ts`: `readAllRows(label, build, max)` returns every row or throws `RowLimitError` (failed read
  or cut short). `pageAll` bug fixed: a last page capped by `max` (max not a multiple of 1,000) no longer counts as the
  end of the table, so `truncated` is now set correctly.
- Paged with `readAllRows` (stable order + `.range`): admin question bank (admin.service.ts), exam-knowledge import
  allow-list, the mock question pool (assessment.service.ts `ensureMockTestQuestions`; its catch leaves the mock without
  questions instead of drawing from a partial pool) and the curriculum blueprint. Curriculum coverage uses `pageAll`; a
  cut-short read counts as a failed read, and the matrix shows "unavailable". The intake items and map items use
  `pageAll`; a cut-short read gives DB_ERROR.
- **Not paged, on purpose:** adaptive-analytics.service.ts:424 / 1040 select columns that do not exist
  (`question_text`, `topic_id`, `difficulty`): they return 42703 today (verified read-only), so they give 0 rows and
  cannot be cut short. They are listed as REVIEWED in the gate; a fix of those reads must page them.
- Gate ROW-LIMIT-FIX (`scripts/test_row_limit_fix.cjs`, offline list + CI): helper behaviour, pins on every fixed read,
  and a scan of all `questions` / `syllabus_intake_items` / `syllabus_map_items` reads (33 today, all bounded), with 6
  negative controls. Real-data check (read-only): 795 / 795 rows via 1,000- and 100-row pages; cap 250 → RowLimitError.
- LOW master-tree / alias reads (214 nodes) are not changed in this release.

## ADMIN-LIST-COUNT-LABEL: the /admin/students list header says how many test accounts it includes

**Status:** logged 2026-12-03 (owner, after closing ADMIN-QA-EXCLUDE). The cards show real accounts only, but the list
header still reads "32 accounts" (the list pages every account, QA included). **Work:** "32 accounts (incl. 4 test)",
the test number from `fn_admin_user_counts().auth_qa`. Ride along with the next admin change.

## SECDEF-RATCHET-SR6: every allow-list max = baseline + the documented rule-line changes, in ONE gate

**Status:** logged 2026-12-03 (owner, separate phase). SECDEF-RATCHET-EXACT (SR-5 exact) now fails when a live count ≠
its max, but an undocumented raise that comes WITH a new function (count and max both +1, no rule line) still passes
SR-5; today only the older phase gates (C-05, O-09, P1-03, M-3) recompute max from the rule lines, each for its own
categories. **Build:** SR-6 in the ratchet — for EVERY category, max = a recorded baseline + the sum of the documented
"raised / lowered by exactly N" rule lines (one parser, the phrasings the old gates use), with negative controls (an
undocumented +1 with a new function → FAIL; a rule line without the max change → FAIL); then the old per-phase copies
can point at it.

## ADMIN-QA-EXCLUDE-2: exclude QA activity from admin activity counts

**Status:** logged 2026-12-03 (owner decision (c)). Admin counts of QA ACTIVITY still include the QA identities:
`test_attempts` (overview, competition intelligence, premium), `user_adaptive_profiles` (adaptive cold / warm),
`live_test_registrations` (competition intelligence) and the premium "unique active candidates". Read-only check
2026-12-03: 1 of 42 attempts and 0 entitlements belong to QA identities. **Work:** the same QA-domain rule (a
service-role count function or a join on auth.users), extend QF-7 to these counts, negative controls.

## WITH-SERVER-PORT — DONE 2026-12-02 (with LIVE-QUEUE-1): with-server refused on ANY Next.js process on the machine

**Done:** `blocksPort()` (scripts/live/_foreign.cjs): with-server refuses only for a process aimed at ITS OWN port (an
explicit host:port / -p / --port, or a port-less `next start` on 3000); every other server / audit process is printed
as one note and ignored. Its own port being taken is still refused (the free-port check). CI-SUPPORT C-11: 8 port cases
(incl. another session's `next start -p 3109`) + 2 negative controls.
**Priority raised 2026-12-01 (owner):** it now blocks PARALLEL SESSIONS of this project (SPEED-RULES-1 worktrees): on
2026-11-26 the LANDING-2 server checks were refused because another session's `next start -p 3109` (worktree
cl-admin-mfa-ux-1) was running. **Scope of the fix: its own port + its own process tree only** — another worktree's or
project's server on another port is never a reason to refuse; its own port taken by someone else is reported clearly.
**Status:** logged 2026-11-24 (owner). `scripts/live/with-server.cjs` refuses to start when any "foreign" next server /
audit process runs anywhere (e.g. the E:\collab10x e2e harness on port 3100 blocked every LIVE-GREEN-1 3b / 3c local
check). **Fix:** refuse only when its OWN port is taken or a process of its own tree / this worktree is still running;
another project's server on another port (or this port, reported clearly) must not block unrelated work.

## LANDING-2-RPC: replace the landing's service-role read with public read functions

**Status:** logged 2026-11-26 (owner decision D2 + D3, LANDING-2). `lib/landing/public-stats.server.ts` is the ONE
landing-path user of the service role (owner-approved exception): (a) the exact servable practice-question count and
(b) the owner-curated sample questions by id. **Fix:** two public `SECURITY DEFINER` read functions (STRICT migration,
explicit columns, the same filters: published, current published version, not PRO-reserved, not a QA fixture, valid
answer key + explanation, never in a live / upcoming / scheduled mock), granted to anon; then the module uses the
public client and LANDING-1 LD-8 / LANDING-2 drop the exception.

## LANDING-2-FOLLOW-UPS: open points from landing v2 (report only)

**Status:** logged 2026-11-26.
- **Star card question count:** the per-exam practice-question count is not shown (D2 allows only the platform-wide
  count, shown in the numbers strip); lessons + full mocks are exam-scoped.

## TEST-CONTENT-PUBLIC-COUNT: test-content lessons may leak into public counts and lists

**Status:** fix (a) + (b) approved 2026-12-04 (owner), not (c). Migration 155 APPLIED 2026-12-04 (backup
pre-155-2026-12-04T11-54-49-resilient, local PG cycle + 4 negative controls, project dry run, gate TEST-CONTENT-155-LIVE).
SSC CGL: exam page 16 lessons = course "lessons ready" 16. **CLOSED** (70f82ec; push run 47337522918, live dispatch
47337548240 fully green incl. TEST-CONTENT-155-LIVE; production anonymous: exam 16 = course 16, both Current Affairs
rows "Coming soon" with no link).
Current Affairs (owner): excluded from every lesson count; its row (exam page AND course) reads "Current affairs: live
feed" with a link to /current-affairs only when ≥ 1 published CA article exists, else "Coming soon" with no link.

**Why:** the 154 dry run showed the SSC CGL exam read model counts 1 servable lesson for "Number System" that is
`is_test_content = true` (on the unmapped TOPIC node). fn_servable_node_lessons() does not filter test content; only some
readers (e.g. the sitemap) do. 154 removes this one count (explicit-only rule), but other readers may still show it.

**What:** sweep every public count / list for is_test_content leaks — exam page (read model counts), landing numbers,
course outline, sitemap, search, topic / lesson pages, coverage — anonymous reads only; list each reader, whether it filters,
and what a visitor sees. No fix before the owner reads the report.

**Read-only findings 2026-12-04 (Step 0; project DB in a READ ONLY transaction + anonymous production reads, at 33ed9f0):**
- Test content in the DB: 3 documents. Only ONE is servable: `lesson-number-system` (NODE_LESSON, PUBLISHED) on the
  UNMAPPED topic `quantitative-aptitude.number-system`. The other two (concept lesson, topic summary) are ARCHIVED.
  fn_servable_node_lessons: 18 rows, 1 of them test content. No DB function filters `is_test_content` (only
  migration 122, which added the column).
- **LEAK 1 — exam page lesson count:** /exams/ssc-cgl shows "18 lessons" (components/exams/exam-syllabus-section.tsx
  ← read model `totals.servable_documents`); the course shows "16 lessons ready". 154 limited the read model's
  per-node `td` counts to explicitly mapped nodes but NOT `totals` (its own subquery: every servable lesson of a mapped
  topic) — so the test lesson on the unmapped topic is in the total. 18 = 17 course lessons + the test lesson; the
  course page drops 1 more by its own rule (course-structure.ts: a lesson claimed once / Current Affairs).
- **LEAK 2 — landing (CORRECTED 2026-12-04):** the Step 0 claim "up to 2 of the 104 practice questions may be counted
  because of the test lesson" was WRONG. The "104 practice questions" count does not use lessons at all; the
  "topic has a lesson" check (`lessonNodes`, lib/landing/public-stats.server.ts) is used only to pick SAMPLE questions,
  and the sample list (`LANDING_SAMPLE_QUESTION_IDS`) is empty, so no sample was ever shown or linked to the test
  lesson. Fix (b) still drops test-content lessons from `lessonNodes` (samples cache key v2). The count stays 104.
- Not leaking: sitemap (filters), landing course counts (landing-page-data filters), Hindi counts (filter), course
  outline (0 test lessons: the test lesson is on an unmapped node), read-model per-node counts (explicit since 154),
  exam topic page (no summary on an unmapped topic since E2), /learn/…/number-system itself (served + noindex by
  design, CA-7). Admin readers (coverage, publish impact, exam-knowledge candidates) are not public.
- **Fix options for the owner:** (a) migration 155: read-model `totals` from the same explicit `td` set, and test
  content excluded from read-model counts; (b) public-stats: drop test-content lessons from `lessonNodes`;
  (c) data: archive the test lesson — NOT recommended (CA-7 says the perf gate reads a test lesson).

## LOGO-UX1-FLAKE: LOGO-UX1-E2E red twice (live dispatch 46870163416, 2026-12-02; scheduled run 47199901273, 2026-12-03)

**Closed 2026-12-06 (owner rule "closes only if green"):** LOGO-UX1-E2E green in the scheduled run 47595801212 (42faaff,
shard db 52: 15 lines, 0 fail lines), after green dispatches 47484950471 / 47539845063. That run was red for another
reason only (CLEANUP-2-FLAKE, 2nd time).

**Status:** opened 2026-12-04 (owner). Investigate READ-ONLY after live dispatch 47246621225: which step fails (the CI log
shows only "1 fail line, unnamed"), and whether a failed run leaves fixture rows / stored files behind (body slug
`qa-logo-fixture-<run>`, the qa-syllabus-test logo override, storage objects). No fix and no clean-up without the owner.

**Read-only findings 2026-12-04 (after dispatch 47262048674, where LOGO-UX1-E2E passed 15/15):**
- Both reds are an EXCEPTION, not a failed check: a full run prints 15 PASS lines and a failed `step()` never stops the
  run; both reds printed fewer lines plus one fail line, i.e. the `.catch` line `FAIL  suite — <message>`, which
  run-quiet reports as "unnamed". The steps after the throw were skipped; the `finally` cleanup ran.
- 47199901273: 13 PASS + 1 WARN = the 11 steps before L-10 + the 2 CLEANUP steps, and the WARN is "cleared the QA exam
  override left by a failed L-10" → it threw inside L-10 (exam-level override on qa-syllabus-test), after the save.
- 46870163416: 7 PASS, 0 WARN = L-9a, L-1a, L-9b, L-2, L-3 + the 2 CLEANUP steps → it threw in the Add-body phase (L-1b),
  before the body logo step.
- Two different places, so no single broken step: most likely a Playwright wait timing out under CI load (several waits
  in those phases use the 30 s default). The exact message is not recoverable: the only remaining artifact
  (gate-logs-live-gates-pages-1 belongs to run 46870163416, not 47199901273 as first noted) was downloaded with the
  owner's OK and holds only LANDING1 screenshots, no LOGO-UX1 log; the job log prints only "failing [unnamed]".
- Leftovers (project DB, read-only): 0 `qa-logo-fixture-%` bodies, no override on qa-syllabus-test, 0 org-logos objects
  for a missing body or exam, 0 objects under the QA exam folder. Nothing to clean.
- **FIXED 2026-12-05 (test-only):** a throw now prints `FAIL  <phase> (threw) — <message>` (phase = the check in progress, L-9a … L-8 / CLEANUP), so run-quiet names it (proved: `failing [L-10]` vs the old `[unnamed]`); L-1b and L-10 waits / clicks have explicit timeouts (prepared 45 s, clicks 30 s, card 45 s). First exercised by the next live run (nightly).
- **Fix approved (owner 2026-12-04), as its OWN small change, not in E2:** name the thrown phase in the fail line (track
  the current step, print `FAIL  L-10 (threw) — <message>`) so the next red is named; give the waits in L-1b / L-10
  explicit timeouts.

## NEXT-CYCLE-1: "Start next cycle from the live version" for exam-by-exam syllabi (before the 2027 cycle)

**Status:** logged 2026-12-04 (owner, E2 Step 0 decision 1: NOT in E2). Needs migration 155: `fn_syllabus_create_draft`
copies a version's nodes and mappings but (a) not `exam_syllabus_canonical_mappings.position` (the exam's own order is
lost) and (b) sets metadata `{copied_from_version_id}` without the `exam_intake` marker, so `fn_syllabus_exam_draft_open`
refuses the copy as "an older DRAFT" and per-subject "Update" cannot run on it. Fix: when the source version carries
`exam_intake`, the copy carries the marker and the positions. Then the E2 exam screen gets "Start <next cycle> from the
live version" (calls the existing create-draft path with the new cycle). Must land before any exam's 2027 cycle opens.

## EXAM-INTAKE-1 E2 decisions (owner, 2026-12-04) — what E2 Step 1 built on

**E2 CLOSED (2026-12-04):** released as 33ed9f0 (push run 47288998207 green, deploy-smoke + post-promotion smoke green,
live dispatch 47298528616 fully green: db / dbfree / security / pages / journeys; EXAM-INTAKE-E1-LIVE 32 and
EXAM-INTAKE-E2-LIVE 15 lines PASS). Anonymous production check: /exams/ssc-cgl/course 200, "16 lessons ready · 9 of 59
topics have lessons" (same as before the release); /exams/ssc-cgl/quantitative-aptitude/number-system 200 listing CGL's 3
mapped subtopics, no test-content lesson summary; unknown topic 404.

- **Explicit downward, labels upward (owner fix before release):** content (course, lesson lists, counts, prompts) reads
  `explicitExamUnits`; labels (the lesson page's exam list, the exam topic page) read `coveringExamUnits` = the node or
  ANY descendant mapped. The exam topic page lists ONLY the mapped children (`mappedChildren`) and shows the lesson
  summary only when the node itself is mapped; 308 to /learn only when neither is mapped but an ancestor is; else 404.
  Real data has no CGL topic with an unmapped sibling subtopic and no ancestor-only node, so the unmapped-sibling and
  308 cases are proven offline (R-5b / N-10, R-3 / N-6); the live gate reports them as INFO until such data exists.
- **Lesson pages do not render `MasterData.exams`** (COURSE-POLISH-1 shows only "Exam notes"): the label fix restores
  the data, with no visible change on /learn.
- **Local-only server-check differences (Windows):** BRAND2 P-07 (/learn 111 kB > 110 kB) and SHARP-TRACE; both green
  in CI (push run 47288998207).

- **Paper numbers (decision 2): the draft's paper carries the pattern's NAME only.** No reader depends on the syllabus
  copy of the paper numbers: the exam page reads `exam_patterns`; the course, exam-topic and lesson-generator readers
  use UNIT numbers; `fn_syllabus_validate` does not check paper numbers; the only reader (the full editor's Σ hint)
  handles null. `exam_patterns` stays the single source. Gate EXAM-INTAKE-E2 S-1 fails on any number sent with a paper.
- **Hindi (decision 4), as interpreted:** only a Hindi-LANGUAGE subject (name / slug "hindi", e.g. "General Hindi",
  "English or Hindi") needs Hindi topic names first ("Needs Hindi names first", paste disabled). Read literally ("every
  subject without Hindi topic names") it would block every subject today; owner to confirm.
- **Close matches one at a time** (an alias changes the master for every exam); bulk + Undo only for "reuse all exact"
  and "approve all new subtopics". **Edit link:** "Edit in Mock Tests › Patterns".
- **Readers by explicit mappings (owner rule 2):** the lesson page, the exam topic page and the lesson generator's exam
  coverage list an exam only where its published course maps the node (or the parent of a CONCEPT). A URL the old
  ancestor / descendant rule served answers **308 → /learn/<path>**; others 404. Effect on the generator: a topic's
  LESSON / EXAM_NOTE prompt no longer lists an exam that maps only its subtopics (the 147 CGL subtopic prompts are
  byte-identical: B3-READER digest 7086fb36fba8 before and after). `published-topic-exams.ts` (admin / AI only) unchanged.
- **Pattern cycle (from MOCK-SAFETY-1):** Mock Tests › Patterns now chooses the cycle of a new pattern (refused without
  a choice when the exam has more than one cycle). The rest of MOCK-SAFETY-1 stays separate; an exam with NO cycle still
  gets the legacy auto-created 2026 cycle.
- **SSC GD** has no pattern yet (screen 2 says so) and an older v3 DRAFT (v1): once a pattern exists, that draft must be
  archived before the first subject (screen 2 shows the notice).
- **Measure:** EXAM-INTAKE-E1-LIVE took 201 s in CI against a 240 s cap — re-measure on the next live dispatch.
  EXAM-INTAKE-E2-LIVE measured ~15 s locally (cap 240).

## FLAKY-2026-12-02: ANON-SMOKE-LOCAL [GET] + LOGO-UX1-E2E red once in live dispatch 46870163416 (SPEED-RULES-1)

**Status:** logged 2026-12-02 (owner). Both are non-security gates; both failed ONCE in dispatch 46870163416 (main 4006730,
a test-only diagnostics commit that cannot touch them) and passed in the two dispatches before it (46818694697,
46854014110). CI shows only the check id.
- **ANON-SMOKE-LOCAL** (pages shard): failing check `[GET]` (one fail line of 50). Seen once before (LIVE-GREEN-1 3b,
  "once; green since").
- **LOGO-UX1-E2E** (db shard, `scripts/e2e/logo-ux1.cjs`): one fail line, check `[unnamed]` (7 lines passed).
**Next (owner):** investigate LOGO-UX1-E2E if it fails again — first make its failing step print a named check / DIAG
line so CI shows which step failed.

## DEPLOY-STALL-ALERT: a commit on main that is not promoted within 30 minutes must reach the owner

**Status:** logged 2026-12-03 (owner). On 2026-12-02 the push of 1b84f0f built on Vercel and sat at "Waiting for checks
to complete" from 17:13 UTC: Vercel never sent `vercel.deployment.ready`, so no `deploy-smoke` run existed, nothing went
red and production silently stayed on eb545d8 (found by hand ~38 min later; fixed by a dashboard Redeploy).
**Build:** a scheduled check (like NIGHTLY-ALERT-1) that, for main's HEAD older than 30 minutes, finds no promotion
(`/api/health` version ≠ HEAD, anonymous) AND either no `deploy-smoke` run for that sha or a Vercel status stuck on
"Waiting for checks" → opens / updates one GitHub issue assigned to the owner (sha, age, Vercel status, deploy-smoke
run if any; no hosts or secrets); closes it once production shows the sha. Docs-only pushes count too (they promote as
well). Negative controls: promoted HEAD → no issue; HEAD younger than 30 min → no issue; deploy-smoke red → the issue
names the red run.

## NAV-FOOTER-PAGES-STALE — DONE 2026-12-03: the manual NAV-1 / FOOTER-1 page gates checked the pre-LANDING-2 header and footer

**Done 2026-12-03 (owner-approved Step 1):** FOOTER-1 G-3 checks the approved footer v2 headings, hard-coded (EN Exams /
Prepare / Company / Legal, HI परीक्षाएँ / तैयारी / कंपनी / नियम), rendered AND in content/footer.ts, with negative
controls; NAV-1 P-1 counts only page-level `<header>` banners (AUTH-UX-1's card heading inside `<main>` is content) +
P-1n; FOOTER-1 G-0 preflight stops on a build without `EXAM_UX_FIXTURE=1` (the "30 s click timeout" below was that wrong
build, not stale markup). Runbook 5b names the fixture build. Production links: all 19 header / footer links 200.
**Status:** found 2026-12-02 (runbook step 5b run for the LANDING-2 L-8b fix). `scripts/live/test_nav1_pages.cjs` and
`scripts/live/test_footer1_pages.cjs` are not in CI; they are run by hand against a local build. On the LANDING-2 build
they fail on things the L-8b change cannot touch:
- NAV-1 P-1 (5 of 165): `/auth/login` at every width counts a second header (`headers 1+1`).
- FOOTER-1 G-3: expects the old footer heading copy ("Help & legal" / its Hindi twin), which header/footer v2 removed;
  the run then stops on a 30 s `locator.click` timeout.
**Next:** re-point both to the v2 header (globe language menu) and v2 footer, each with a negative control, before the
next page/markup phase relies on them (runbook 5b).

## UX2A-PRIVACY-HOOK: test_ux2a_landing.cjs cannot run locally under the privacy hook

**Status:** logged 2026-12-02 (owner). The local privacy hook refuses any command that names a file holding the account's
e-mail address; `scripts/test_ux2a_landing.cjs` has the support address as a literal (L-9 JSON-LD check), so UX2A-LIVE
could only be verified in CI (LANDING-2 fix). **Work:** move the address into one shared constant (the footer config's
owner-approved public address) and have the gate import it, so the gate file names no address and can run locally;
keep the check exactly as strict.

## LANDING-SAMPLES: dedicated public sample questions for "Try a question"

**Status:** logged 2026-11-26 (owner). "Try a question" is HIDDEN this release (the module, the client island and the
LANDING-2 gate stay; `content/landing-page/sample-questions.ts` is empty and L2-8 keeps it empty). Today only ONE
published SSC CGL question passes every rule and Reasoning / GA have none, because almost every medium question is in a
live mock. **Work:** the owner / an admin authors 5 dedicated public-sample SSC CGL questions (one each Quant, Reasoning,
English, GA + 1; medium; no images; explanation + topic with a lesson; answer key consistent with the explanation),
NEVER used in any mock; then curate the ids (owner approves the 5 with question, options, answer, explanation).

## ADMIN-CLIENT-SILENT-FALLBACK: the service-role client silently falls back to the anon key

**Status:** logged 2026-12-04 (architect, FEEDBACK-1). `createAdminServerSupabaseClient()` (`lib/supabase/server.ts`)
uses `SUPABASE_SERVICE_ROLE_KEY || supabaseAnonKey`: with the key missing, every "service-role" read or write quietly
runs as anon. RLS then makes most of them fail closed, but the failure looks like "no data" instead of a config error.
FEEDBACK-1 does not change `server.ts`; its submit refuses unless the key is a real service-role key
(`hasRealServiceRole` in `lib/expo/feedback.ts`: `sb_secret_…` or a JWT with role `service_role`, never the anon /
publishable key) and logs one line without values. **Work:** make the admin client throw (or return a typed "not
configured" result) when the key is missing or is not a service-role key; sweep its ~300 call sites for the new failure
mode; gate it offline.

## CLEANUP-2-FLAKE: the mid-journey QA cleanup crashed once (SPEED-RULES-1 flaky, non-security)

**Fix built 2026-12-06 (owner GO "fix now"; closes only when the next nightly is fully green):**
- **Step 0 (read-only):** both failures (47356716511, 47595801212) end ~25 s in = a normal run's length, i.e. at the final
  "nothing references the student" check, not at a 3 s lock wait. Every live shard runs in parallel with live-journeys on
  the same database; in both failures the dbfree shard was in LESSON-PERF-B3-LIVE (signs in as the SAME QA student),
  in the green runs it was in PAY1-B2A/B2B; the db / security / pages shards ran the same gates in green and red runs.
  The exact reason cannot be read back: run-quiet withholds the script's line and CI withholds the server log.
- **Leftovers (read-only count, 2026-12-06):** a failed CLEANUP-2 rolls back everything, so the QA student keeps its
  journey rows until CLEANUP-FINAL (green in both runs). Now: the kept smoke fixture (1 attempt, 1 result, 2 occurrences,
  2 vault rows), its profile + username history, 1 streak row + 1 streak log (smokes after the final cleanup; the next
  run's CLEANUP-1 removes them). auth: 4 permanent QA identities, 1 `@example.test` account created 2026-10-12, never
  signed in, not the e2e default name — unrelated to this flake (left alone; owner decides).
- **Fix:** `scripts/e2e/cleanup-retry.cjs` + `cleanup-student.cjs`: one whole transaction per attempt on a fresh
  connection; retried (≤ 3 attempts, 3 s / 6 s, no attempt after 75 s; cap 120 s): LEFT (a row another session
  committed meanwhile), LOCK_TIMEOUT, DEADLOCK, SERIALIZATION, CONNECTION. Not retried: statement timeout, idle kill,
  a battle room with other players, anything else. Every failed attempt prints `DIAG CLEANUP attempt=n reason=… ms=…
  tables=…` (echoed by run-quiet for a failing gate: names only); a pass after a retry prints one WARN ("warns 1" in the
  summary), so a race stays visible. The "nothing left" check is unchanged — a forgotten table fails all 3 attempts.
- **Tests:** offline gate CLEANUP-RETRY (7 negative controls); local PG reproduction: insert race (LEFT → pass on
  attempt 2), lock wait > 3 s (LOCK_TIMEOUT → pass), persistent leftover (fails after 3, never masked).
- **Follow-up if it recurs:** the DIAG line names the reason / table; if LEFT keeps naming the same table from a
  parallel shard, give that shard its own QA student (or skip its student step during live-journeys).

**Status:** logged 2026-12-04 (EXPO-2 / FEEDBACK-1 release, 04f2c46). Live dispatch 47356716511: `CLEANUP-2`
(`scripts/e2e/cleanup-student.cjs`, live-journeys, right after STUDENT-DRILL) failed `exit 1 · diag CRASH:UNKNOWN` in
30 s; every other gate of the run passed (db 52, security 27, pages 20, dbfree 10, all journeys, payments, student
smokes). The SAME script with the same env passed as `CLEANUP-1` earlier and as `CLEANUP-FINAL` later in the same run,
and `CLEANUP-2` passed in 47337548240, 47316326408 and 47298528616. Not caused by 156: the cleanup's reference check
counts `visitor_feedback.user_id` too, and a read-only check showed its role can SELECT it (0 rows). The quiet log hides
the script's own line ("CLEANUP ROLLED BACK: …" / "ERR …"). Likely a lock or statement timeout in `safeBegin` while the
drill's writes settle. **Work:** let run-quiet print the script's masked one-line reason on failure (the cleanup only
prints counts and table names); then add a bounded retry of CLEANUP-2 on a lock/statement timeout, or a short settle.

**2nd occurrence 2026-12-06:** scheduled run 47595801212 (42faaff): `CLEANUP-2` again `exit 1 · diag CRASH:UNKNOWN`
in 25 s; `CLEANUP-1` and `CLEANUP-FINAL` passed in the same run; every live-gates shard, server-checks and the other
journeys passed (LOGO-UX1-E2E green). Same pattern → the fix above moves up (twice in 3 days = it will keep reddening
the nightly).

## TLS-CHECK-SCRIPT: a repo script for the runbook's pre-write TLS check

**Status:** logged 2026-12-04 (architect, FEEDBACK-1 apply). The rule "before any DB write: ONE TLS check against
GitHub, Vercel and Supabase" (CLAUDE.md, `docs/database/MIGRATION_RUNBOOK.md`) has no script — for 156 an ad-hoc
scratch script was used (verified `tls.connect`, `rejectUnauthorized: true`, root issuer per host; result: USERTRUST,
ISRG, GlobalSign, all authorized). **Work:** `scripts/db/tls-check.cjs` that requires `scripts/db/safe-net.cjs` first,
never prints the Supabase host (label only), uses the default trust store (no bypass, no `NODE_TLS_REJECT_UNAUTHORIZED`),
exits 1 on any failure, `SELF_SIGNED_CERT_IN_CHAIN` or unexpected root; name it in the runbook's pre-write steps; an
offline self-test (fake chains) in the offline list.

## GAMIFY-1-COIN-TOKEN: a gold `cl-coin-*` token for coin visuals only

**Status:** CLOSED 2026-12-04 (EXPO-2, owner answer #4): `--color-cl-coin`, `--color-cl-coin-deep`, `--color-cl-coin-light` in app/globals.css; BRAND-1 B-08 allows them only in stylesheet rules whose selector names a coin (first user: the /expo scene 7 coin). Logged 2026-11-26 (owner-approved, coins only). The footer coins card stays hidden while COINS_ENABLED is
off and uses a brand-blue disc meanwhile. GAMIFY-1 adds a gold `cl-coin-*` token used ONLY for coin visuals — distinct
from the exam-timer amber (`cl-timer-amber*`) — and re-points BRAND1 B-08 to allow exactly that token on coin elements
(never buttons or text).

**Final coin (owner, 2026-12-05) — to apply in GAMIFY-1:** the files are in `docs/design/coin/` (cl-coin.svg,
cl-coin-small.svg, cl-coin-tokens.css, README.md). In GAMIFY-1: copy the SVGs to `public/brand/coin/`; merge
cl-coin-tokens.css into the design tokens, REPLACING the earlier cl-coin-* values (EXPO-2's `--color-cl-coin*` in
app/globals.css; re-point BRAND1 B-08 to the new names); use cl-coin-small.svg at 16–24 px and cl-coin.svg at 32 px and
up. Locked design: claude/DESIGN_LANGUAGE §8. README rules: gold only for coins; always icon + number; one flip when
earned, never looping, off with reduced motion; no emoji; no rupee sign; "Coins have no cash value".

## LIVE-SILENT-SKIP: live journey / smoke steps that skip silently when an element is missing (report only)

**Status:** sweep 2026-11-24 (LIVE-GREEN-1 3b, owner: report-only). Pattern searched in scripts/{e2e,smoke,live} and the
live `test_*.cjs`: an action or check guarded by `if (await x.count())` / `.isVisible()` / a `.catch()` on a wait, with
nothing after it that fails when the element is missing. Fixed in 3b: `scripts/e2e/student-journey.cjs` E2E-08 (the
palette cell; it now fails with its own reason).
- **Silent (a check never runs):**
  - `scripts/live/test_syllabus_browse.cjs:117` — B-5 (topic toggle flips aria-expanded) runs only if a toggle exists;
    no toggle → no B-5 line at all. Should report VACUOUS / fail.
  - `scripts/test_ux2bh_honesty.cjs:290-293` — no `/result` link on /mock-tests → `resultHref` is null and is filtered
    out of the route list; the result page is then never checked.
- **Guarded, but the reason is hidden:** `scripts/e2e/student-journey.cjs:136` — the "Begin Test | Resume" click after
  the reload is optional; if it is needed and missing, E2E-08 / E2E-09 fail without saying why.
- **Not silent (a tolerated wait, then a real assertion on the same element):** ensure-student-fixture.cjs:127-133,
  student-journey.cjs:71-77, student-drill.cjs:55, logo-ux1.cjs:253 / 266 / 272, signed-in-smoke.cjs:193,
  test_exam_ux1_pages.cjs:297, test_auth_ux1_pages.cjs:165, test_brand2.cjs:587, test_ux2b3_mistakes_practice.cjs:209 /
  308 / 336, test_ux2bh_honesty.cjs:220. (scripts/content/capture-marketing.cjs:164 is a capture tool, not a gate.)
- **Next:** make the two silent ones fail or print VACUOUS; give the Resume step its own reason. Separate phase.

## QA-SESSION-RACE: parallel live jobs mint the same QA session at the same moment → verifyOtp 403

**Fix built 2026-11-24 (LIVE-GREEN-1 deliverable 2), proof pending (live dispatch):** `scripts/live/qa-session.cjs`
retries ONLY the race signature, a plain 403 from `/verify` (never captcha, 400 or 429): a fresh link after a random
2–6 s pause, at most 3 attempts in all; then the same `QS-VERIFYFAILED-403` as before. Offline gate QA-SESSION-UNIT
Q-15 + Q-16 (6 negative controls).

**Found** 2026-11-24 (AUTH-UX-1 dispatch 45270202994, QA-SESSION-PROBE Q-01 `QS-VERIFYFAILED-403`).
Read-only finding, no fix yet. The five live jobs each mint a qa-student magic-link session at start-up. In
45270202994 they did so within 9 s, and the two that failed (dbfree, db) finished 50 ms apart (21:34:24.13 / .18):
`generateLink` issues ONE magic-link token per user, so a newer request replaces the older token and its `verifyOtp`
gets 403. In the green nightly 45093554555 the same five probes were spread over 30 s and all passed. The QA users
are unchanged (confirmed, not banned, not deleted, no MFA factor, no pending one-time token), and qa-student signed in
normally at 21:42. The auth settings could not be read (the Management API token answers 403); this project keeps no
rows in `auth.audit_log_entries`. **Next:** make the mint robust: per-job retry with jitter on a 403 from
`verifyOtp` (re-generate, at most 2 tries), or stagger the jobs. Note: qa-admin / qa-staff hold ~450 sessions each
(no cleanup); harmless today, worth a cleanup step.

## NIGHTLY-ALERT-1: a red nightly live run must reach the owner — BUILT (LIVE-GREEN-1 deliverable 1)

**Status:** built 2026-11-24, proof pending (the first nightly after the release must open the issue; the first green
nightly must close it). Owner decisions: assignee from the repository variable `NIGHTLY_ALERT_ASSIGNEE` (empty → the
issue is still opened, unassigned, and says so); nightly only, manual dispatches never touch the issue. The last
ci-gates job `nightly-alert` (schedule only, `always()`, job permissions `issues: write` + `actions: read`,
GITHUB_TOKEN, no secret) keeps ONE open issue "Nightly live run red" (label `nightly-red`): red → open or comment;
green → comment and close. The repository is public: the text is the run link, the commit and the gate summary lines of
the failed jobs only, each line filtered (`scripts/ci/nightly-alert.cjs`; offline gate NIGHTLY-ALERT, 11 checks,
18 negative controls).

## SEO-1 note: auth-page indexing (owner, 2026-11-24)

The auth pages are indexable today. Owner plan, done in SEO-1: noindex forgot-password, update-password (reset) and
confirm-age; keep login and signup indexable.

## AUTH-PHONE-GAP: short auth forms leave empty space above the footer on phones

**Status:** logged in AUTH-UX-1, 2026-11-24 (owner). On phones (< 1024 px) the sign-in / forgot / reset forms are short,
and the shared site layout keeps the footer below the first screen (the main area's minimum height), so an empty band
sits between the form and the footer (AUTH-UX-1 screenshot sign-in-390). The auth split itself sets no minimum height
below 1024 px. **Next:** let auth pages size to their content on phones (or place the footer closer) without a layout
shift — check CLS at the five sizes and the other visitor pages.

## FOOTER-BAND-CLAIM: the sign-up band says "Free daily mock, current affairs and practice." ungated

**DONE in LIVE-GREEN-1 3b (owner, 2026-11-24):** the band copy is always true — EN "Timed mock tests, topic practice and
a Mistake Vault." / HI "समयबद्ध mock tests, टॉपिक practice और Mistake Vault।" (no daily-mock / current-affairs claim;
gate LANDING-1 LD-10 (c)). Original entry below.

**Status:** logged in AUTH-UX-1, 2026-11-24 (owner decision 3). `content/footer.ts` `bandText` claims a daily mock (no
reliable source yet — NAV-TODAY-MOCK-1) and current affairs without any check that they exist. The auth pages no longer
make either claim (static true features only). **Next:** gate the band copy on real data or reword it to true features
(don't oversell).

## BRAND-ICONS-LANDING: brand-compatible icons for the landing "How it works" steps 04–06

**Status:** logged in BRAND-ICONS-1, 2026-11-23 (owner decision 1). The landing "How it works" list and the loop
diagram stay on the landing's own 30-grid icons: only steps 01–03 (Learn, Practice, Mock) are brand meanings, and
mixing sets in one row breaks spec §4. **Next:** design brand-compatible icons for 04 Find weak topics, 05 Fix,
06 Improve first; then switch all six steps (list + loop diagram) together.

## BRAND-ICONS-2: sweep the remaining icons of the 9 meanings

**Status:** logged in BRAND-ICONS-1, 2026-11-23 (owner decision 2). Left unchanged in BRAND-ICONS-1: the memory-lock
page heading (Lucide `Lock`), the practice page (`Bookmark`, `BookOpen`, `Repeat`, `Zap`), the dashboard empty states
(`BookOpen`, `Layers`) and the other ~200 files that import Lucide directly. **Next:** move the meanings to
`<BrandIcon>` and the utilities to `<Icon>` (components/icons/).

## BRAND-ICONS-16PX: simplified 16 px drawings for six brand icons

**Status:** logged in BRAND-ICONS-1, 2026-11-23 (owner decision 3). At 16 px the signature triangle of practice, mocks
and memory-lock nearly vanishes, the results arrow and the current-affairs marker are 1–2 px, the mistake-vault dial
is busy. Until simplified drawings exist they never render below 18 px (BrandIcon clamps them — `BRAND_ICON_MIN_18`,
gate BRAND-ICONS-1 B-5); home, learn and todays-mock are fine at 16. **Next:** draw 16 px variants (masters + data).

## DEPLOY-GATE-1 (TOP PRIORITY): production must not update until CI passes

**Status:** CLOSED (2026-11-23). Vercel Deployment Checks hold every production promotion on the commit status deploy-smoke (.github/workflows/deploy-smoke.yml on vercel.deployment.ready: payload validated, sha on main, scope/offline/server-checks of that sha green, anonymous bypass smoke incl. /api/health == sha); post-promotion-smoke.yml after promotion. Proofs: green 7cc9e50 (run 45145649905), f20d72e (45172463095); red 4f03c5e (ci-gates 45177694506 offline red → deploy-smoke 45178045777 failure → not promoted, production stayed f20d72e, 11 samples); green 6ab82a0 revert (45179269980, post-promotion 45180852313).

**Why:** every push to `main` deploys to production on Vercel at once, in parallel with the CI push run. In FOOTER-1
the push runs 45076387392, 45078679939 and 45122761534 failed (server-checks) while those commits were already live; the
footer was reverted afterwards. A red CI run must never mean a changed production site.

**Options to investigate (pick one, then gate it):**
1. **Vercel Deployment Checks** (project setting): mark the GitHub `ci-gates` checks (offline, server-checks, …) as
   required, so a production deployment is built but **not promoted** until they pass. Confirm the plan supports it and
   move prod-smoke (which today runs against production) to after promotion.
2. **Promote after CI:** stop auto-assigning the production domain for `main` (deploy to a preview URL) and let a final
   CI job promote that exact deployment (`vercel promote <deployment>` with a scoped token as a repo secret) only when
   every required job is green; prod-smoke then runs on the promoted site.
3. **Branch protection + merge queue:** work lands on `main` only through a PR whose required checks passed (the
   local-first flow pushes `HEAD:main` today — it would push to a branch and merge after green).

**Done when:** a deliberately red push leaves production on the previous deployment (proved once, with a gate or a
documented dry run), and RELEASE_RUNBOOK.md describes the new order: push → CI green → promote → prod-smoke.

## FOOTER-1-R6: the footer phase is reverted — AUTH1-RESILIENCE-HANG R-6 fails in CI ("/" not the same page)

**Status:** BLOCKED, 2026-11-23. FOOTER-1 (`0529197`, `3db0ace`, `09d01c5`) was reverted on the owner's instruction;
the R-6 diagnostics (`56ecc79`, R6-DIAG-1) stay. CI diagnostic (push run 45122761534):
`R-6 check=same route=/ status=200 ms=5079 same=no anonms=45 at=16 attr=none` — the signed-in "/" (answered after the
5 s hanging auth read) differs from the anonymous "/" of the same round (45 ms) at character 16, i.e. in the comment
right after `<!DOCTYPE html>` that only the build-time page carries. Hypothesis (not proven): the anonymous request got
the stale build-time "/" and triggered ISR regeneration; the slower signed-in request got the regenerated page. Not
reproduced locally (clean-cache CI-style builds pass, also when stale). Next: use the diagnostic on a branch run to
confirm, then decide whether R-6 should compare the page content without the build marker or the footer changed what
makes "/" regenerate during the run. Full work is in git history (revert commits) and the FOOTER-1 report.

**Update (FOOTER-1 retry, 2026-11-23): root cause confirmed; R-6 fixed in the test (owner-approved).** Branch dispatch
45192731692 (R6-DIAG-2): anonymous "/" `x-nextjs-cache=STALE`, build-id comment present, 145089 chars; signed-in "/"
(5 s later) `HIT`, no comment, 145061 chars — exactly the 28-char `<!--BUILD_ID-->`. Next.js 15.5 inserts that comment
after the doctype ONLY at build-time prerendering (`createPrefetchCommentStream(isBuildTimePrerendering, buildId)`);
runtime ISR regenerations never carry it. "/" revalidates every 60 s, so a round can straddle a regeneration. R-6 now
compares the signed-in "/" byte-exact with the anonymous "/" of the SAME generation (fetched before OR right after it),
and every anonymous "/" must pass a session-marker guard (R6-SAME-GEN).

**Open (no work now): why main's build-time "/" lacks the build-id comment but the branch's has it.** Local builds:
`8b5b47e` (main) `.next/server/app/index.html` starts `<!DOCTYPE html><html …` (no comment) while the FOOTER-1 branch
starts `<!DOCTYPE html><!--<BUILD_ID>--><html …`. Both static paths in Next 15.5.23 (`continueFizzStream`,
`continueStaticPrerender`) insert it when `isBuildTimePrerendering`; so main's "/" is presumably produced by a path where
that flag is false (e.g. a postponed / dynamic prerender — main's footer band streamed through Suspense, FOOTER-1's
does not). Also seen on main: "/" changes length between regenerations (135917 ↔ 135966 locally), so the old R-6
passed by timing only. To confirm: trace which prerender path builds "/" on each commit.

## MAP-EXAM-1: explicit exam links for the 12 unlinked published CGL questions

**Status:** logged by the architect, 2026-10-27 (content-health ruling).

**Why:** content health counts a question for an exam only via an exam mapping, its past-paper source, or membership in the exam's mock tests. 12 of the 112 published SSC CGL questions have none of these. The DB has 0 `exam_question_mappings`.

**How (a separate data step, later):**
1. List the 12 questions.
2. The owner confirms each question's exam.
3. A reviewed, audited insert into `exam_question_mappings` (backup → dry-run → apply), then content health shows them.

## LEGACY-60: the 60 answered legacy practice questions (CONTENT-SOURCE-1 S2)

**Status:** logged by the architect, 2026-10-27 (skipped by CONTENT-IMPORT-1).

**Why held:** they have answers but no explanations. `fn_import_question_drafts` (and gate 1) require an explanation of at least 40 characters, so they cannot enter as "empty + flagged". They also live inline in legacy HTML pages and need a parser.

**Options:**
- **(a)** we write the explanations, then use the normal import path;
- **(b)** a migration that allows an empty explanation for DRAFT only (publish would still require one).

## TAXONOMY-HINDI-1: a Hindi subject for SSC GD (240 rows)

**Status:** logged by the architect, 2026-10-27.

**Why:** `Hindi.csv` (the SSC GD Hindi-language paper) cannot map. The canonical taxonomy has no Hindi subject, and its grammar topics are not the English ones.

**How:**
1. The owner / syllabus work creates the subject and its topics (taxonomy service; never by the importer).
2. Add exact names to `scripts/content/content-import-1.topic-map.json`.
3. Re-run CONTENT-IMPORT-1: it is idempotent, so only the new rows are imported.

**Step 0 findings 2026-12-05 (read-only; one READ ONLY transaction; no code, no DB write):**
- The master tree has **no Hindi subject and no Hindi-like node**: 4 subjects (English Comprehension 40 nodes below,
  General Awareness 55, General Intelligence and Reasoning 51, Quantitative Aptitude 64). `name_hi` exists: 0/4 subjects,
  27/63 topics, 0/147 subtopics filled.
- **No clash with the English grammar topics:** uniqueness is per sibling slug (`uq_canonical_sibling_slug` on parent +
  slug) and per path (`uq_canonical_hierarchy_path`), so `hindi.sandhi` or a Hindi "noun" topic can coexist with
  `english-comprehension.*` without any schema change. **No migration is needed for the subject itself.**
- **SSC GD** (`ssc-gd-constable`, inactive) has ONE DRAFT syllabus version — the owner's work in progress through the new
  screens; not touched, not read beyond its status. No MASTER map session is open.
- **Order conflict to settle (owner):** the older BILINGUAL-1 design (docs/content/BILINGUAL_1_DESIGN.md:122) says
  "BILINGUAL-1 before any Hindi pairing work (TAXONOMY-HINDI-1 …)"; the newer SYLLABUS_MAP_1_DESIGN.md:217 (owner
  2026-11-12) runs TAXONOMY-HINDI-1 between B3 and B4 with no BILINGUAL-1 dependency. A Hindi *subject* (taxonomy) is
  not a second language version of the same content, so the newer order looks right — but the owner decides.
- **The "How" above is stale:** it predates SYLLABUS-MAP-1 and EXAM-INTAKE-1. Two current routes exist: (a) MASTER_INTAKE
  v1 (map-intake, F1 prompt, owner review in the master queue) as the design says; (b) the EXAM-INTAKE E1 "subject
  paste" the owner is already using for GD (pattern → subjects one by one). Either creates the subject + topics with
  outlines; the CONTENT-IMPORT-1 re-run for the 240 Hindi.csv questions comes after (separate, DB writes).
- **Proposed Step 1 (after 8 Dec, owner decides the route):** the owner creates "Hindi" (subject_type language, name_hi
  "हिन्दी") and its topics / subtopics through the chosen screen; done-when per the design: one subject, idempotent
  re-run, `name_hi` present, master gap re-run returns nothing new, no CGL or English node changed. No migration
  expected; if one turns out to be needed it waits until 8 Dec.

**Route decided (owner, 2026-12-05):** the owner creates an empty "Hindi" subject in the Master tree page → adds it as a
section of SSC GD's pattern (Mock Tests › Sections) → pastes the Hindi topics via the normal subject paste on the exam
screen. **HINDI-EMPTY-SUBJECT (code, no migration)** made that route work:
- an EMPTY Hindi subject is no longer "Needs Hindi names first" (it was blocked because a subject with no topics counted
  as missing Hindi names); a Hindi subject whose EXISTING topic lacks a Hindi name still blocks;
- the requirement moved into the paste check: every pasted topic / subtopic of a Hindi subject needs a Latin "name"
  (plain English letters; it becomes the slug) AND a Devanagari "name_hi"; near-identical siblings (same slug) are
  refused; the server refuses with plain messages, the screen shows them live;
- the per-subject prompt for a Hindi subject says so, with the example ("name": "Sandhi", "name_hi": "संधि"), and warns
  against near-identical sibling names; other subjects are unchanged;
- gate HINDI-EMPTY-SUBJECT (scripts/test_hindi_empty_subject.cjs, offline list + CI) with 6 negative controls.
Then: Hindi.csv (240 questions) via CONTENT-IMPORT-1 as a separate step.

## MAP-REVIEW-1: owner confirms topics for 158 unmapped rows

**Status:** logged by the architect, 2026-10-27.

**What:** `docs/content/MAP_REVIEW_1.csv` (from `scripts/content/map-review-1.cjs`) lists, per row ref:
- up to 3 suggested canonical topics (under the row's subject);
- the reason;
- an empty `owner_decision` column.

**Rule:** nothing is auto-mapped. Confirmed decisions become topic-map entries, then a re-run. A decision to "reject" (for example the stale 2025 Current Affairs rows) is also allowed.

## BILINGUAL-1: one current published version per language (design only)

**Status:** design in `docs/content/BILINGUAL_1_DESIGN.md`, 2026-10-27. No migration until the architect's go.

## RETIRE-SRS-1: retire `spaced_repetition_schedules`

**Status:** logged by architect ruling (b), 2026-10-25.

**Why:** the table is a dormant SM-2 schedule store with 0 rows and no app reader or writer. Memory Lock (F5, migration 095) schedules on the canonical `user_mistake_vault` instead, so the old table is a parallel store that nothing uses.

**When:** only after Memory Lock has been stable in production for 2 weeks.

**How:**
1. Write a migration with a rollback, and dry-run it.
2. Take a resilient backup.
3. Confirm the table still has 0 rows.
4. Drop the table and `fn_update_spaced_repetition_review`.
5. Lower the SECDEF allow-list max in the same change.

## LANG-VERSIONS-1: language versions for learning documents

`document_versions` has no language column, so articles are single-language. Following the student's content-language preference (R9) for articles needs a schema change.

## PLAYER-RESUME-SERVER: resume position on any device — DONE 2026-10-25

Done by migration 099 + Q6 part B: `test_attempts.last_question_order` / `visited_orders` hold the position; the player restores it from the server and keeps localStorage as a cache only.

## MFA-DB-2: admin MFA in every staff policy and function — DONE 2026-10-25 (migration 102, with the NULL-BYPASS-1 fix)

Logged by the architect (2026-10-25). 098 makes `fn_jwt_is_admin_or_staff()` require AAL2 when the flag is on, but 43 inline RLS policies and 15 functions check the staff / admin role without it. Each must use the AAL2-aware helper (or an equivalent check) before launch.

## GRANT-AUDIT-1: table-level client write grants — DONE 2026-10-25 (migration 100)

**Done:** the architect gave the GO on 2026-10-25; migration 100 is on main and the ledger says APPLIED 2026-10-25 (checked 2026-11-11).

Original entry:

Found with ATTEMPT-INTEGRITY-1 (099): a table-level INSERT / UPDATE grant to `authenticated` overrides column revokes. Thirteen more tables have table-level client write grants plus client write policies: learning_activity_events, custom_practice_sessions, discussion_threads / discussion_messages / discussion_votes / discussion_moderation_flags, study_plan_items, user_study_plans, user_bookmark_folders, user_question_bookmarks, user_exam_goals, user_lesson_notes, user_notification_preferences. Report: docs/reports/security/GRANT_AUDIT_1.md. Fix: migration 100 (held, dry-run + smoke 13/13 rolled back), applied only on the architect's go.

## COMMUNITY-REPLY-1: community replies always fail — DONE 2026-10-25 (migration 101)

`fn_post_discussion_message` now takes the activity row's topic from the thread (no topic → no row), uses an allowed event type with `metadata.kind = COMMUNITY_DOUBT_ANSWERED`, and can never fail a reply because of analytics.

## FLASHCARD-REVIEW-1: DONE 2026-10-25 (107 + 108, with COINS-OFF-1)

Reviews and deck completions work again: the activity row follows the 101 pattern and the coin-reward inserts were removed (comment: "coin rewards: re-enable in F10 via the coin ledger"). Verified live: zero new REWARDED rows, and the 102 / 105 gates still deny.

## F10-COINS-INVENTORY: everything that awards or moves coins (for F10)

Read-only, 2026-10-25. **Existing data:** 10 REWARDED `gamification_events` rows, all `MOCK_TEST_COMPLETED`, worth 208 coins; `coin_ledger` has 11 rows and `coin_wallets` 6.

**Database functions** (client-callable unless marked service):
- `fn_award_gamification_reward` (service): events, ledger and wallets.
- `fn_claim_reward_item` and `fn_reverse_reward_claim` (service): ledger and wallets.
- `fn_record_qualifying_streak_activity` (service): wallets.
- `fn_resolve_errata_report` (service): awards a bounty through `fn_award_gamification_reward`.
- `fn_evaluate_descriptive_submission` and `fn_finalize_battle_room`: award through `fn_award_gamification_reward`.
- `fn_mark_accepted_answer` and `fn_vote_discussion_message` (5-upvote milestone): REWARDED events.
- `fn_submit_flashcard_review` and `fn_complete_deck_review_session`: rewards **removed by 107 / 108**.

**App code:**
- `services/assessment.service.ts`: the mock-completion gamification event, and the wallet read.
- `services/live-test-reward.service.ts`: ledger and wallet writes.
- `services/gamification.service.ts`.

## PAY-FULFIL-1 → F9 — SUPERSEDED by F9-B (migrations 113 + 114, APPLIED 2026-10-26)

**Now:** `fn_fulfil_pro_order` (114) is the one fulfil path for the client verify and the webhook. It is idempotent on the payment id, rejects a payment id used for another order, and is service-role only. The two checks skipped in 106 (replay → no double fulfil; same payment id on another order → rejected) are the F9-B gates `scripts/test_f9b_payments.cjs` and `scripts/live/test_f9_pricing.cjs`. **Still open:** the legacy `fn_verify_and_fulfill_payment` and `fn_process_payment_webhook` still exist in the DB (service-role only, fail closed, no app caller). Retiring them needs a migration and a GO.

Original entry:

Architect ruling, 2026-10-25. `fn_verify_and_fulfill_payment` is rebuilt in F9 (Pricing + Razorpay) on the canonical `user_entitlements` schema (`starts_at`, `expires_at`, `is_active`), for one-time 3, 6 or 12-month plans with no auto-renew. Until then it stays service-role-only, unused and fail-closed (106 applied).

Two 106 checks were SKIPPED and move into F9: "valid → PAID once, replay → no double fulfil" and "the same payment id on another order → rejected".

## CUSTOM-PRACTICE-1: redesign custom practice on the practice engine

Architect ruling, 2026-10-25. Custom practice must use the practice engine and never exam attempts. `fn_start_custom_practice_session` inserts `test_attempts` without `mock_test_id`, so it always fails today. Nothing calls it: no app code and no database function. Client EXECUTE has been revoked since 090 (SECDEF-S2-2): only `service_role` and the owner can run it. So the planned migration 110 would have been a no-op and was not created.

## TOPIC-CONTEXT-1: CLOSED — not a bug (2026-10-25)

**Note (2026-11-11):** the `held-104` branch no longer exists, locally or on origin. 104 is not on main and not in the ledger. If `public.topics` is retired, write the validation again as a new migration.

Original entry:

Logged in error while testing 101. `public.topics` is a live table that mirrors the 36 canonical `TOPIC` nodes (same ids), so `fn_create_discussion_thread('TOPIC', …)` already works. The 104 smoke proved it, B-1. Migration 104 (validate against `canonical_taxonomy_nodes` directly) is on branch `held-104` and NOT applied. Apply it only if `public.topics` is retired later.

## NULL-BYPASS-2: deny branches a NULL can skip — DONE 2026-10-25 (migration 105)

**Done:** the architect gave the GO; migration 105 is on main and the ledger says APPLIED 2026-10-25 (checked 2026-11-11). The payment functions named below were handled by 106 (fail closed) and F9-B (see PAY-FULFIL-1).

Original entry:

Report: `docs/reports/security/NULL_BYPASS_2.md`. Migration 105 is on branch `held-105`: chunked smoke 10/10, dry-run OK, NOT applied, needs the architect's go.
- `fn_submit_battle_round_answer`: an answer is accepted before the round has a start time, with latency 0. Proven, rolled back.
- `fn_submit_flashcard_review`: an author-less private deck can be reviewed by anyone. Proven, rolled back.

Payment functions with the same pattern (`fn_process_payment_webhook`, `fn_verify_and_fulfill_payment`) are listed for a separate payments ruling.

## DOMAIN-CUTOVER-1: couragelibrary.in still serves the legacy site

Logged by the architect (2026-10-25). `couragelibrary.in` / `www.couragelibrary.in` still serve the legacy site; the new app is only on `couragelibrary-next.vercel.app` (the email images are at `/email/*.png` there). After the cutover: optionally point the email image base to `couragelibrary.in/email/`, and update the Supabase Site URL / redirect URLs. Do not touch DNS or the legacy project from this repo.

**After-cutover check (architect, 2026-10-26):** the live auth emails load `https://couragelibrary.in/email/{banner,strip-main,strip-cnts}.png`. Verify that each returns **200 `image/png`** and matches `public/email/*.png` (sha256). On 2026-10-26 all three returned 307 → `www.couragelibrary.in` → **404** (`text/plain`), so the emails currently show alt text instead of images. The same files ARE served by `couragelibrary-next.vercel.app/email/` (sha256 equal, the cyan v3 CNTS tile).

## STUDENT-DASH-1: new-student dashboard

Logged by the architect (2026-10-26). A brand-new student sees empty cards on `/dashboard`. Replace them with first-step guidance (pick an exam → take the first free mock → see the Mistake Vault fill up). It must use real state only (R12), with one primary per screen (R4).

## F5-DRILLS-MANUAL: manual Memory Lock items in drills

Once 095 is live, `fn_generate_mistake_drill` may pick manual Memory Lock items, which have 0 mistakes. The app-side lists already filter `total_mistakes_count >= 1`; the SQL generator needs the same filter.

## BUILD-FONT-1: `next build` intermittently crashes in next/font/google — DONE (HOME-1, 15d7773)

**Done:** fonts are self-hosted in `app/fonts/` (woff2 subsets, OFL, `NOTICE.md`) and loaded with `next/font/local` in `app/layout.tsx`. No file under `app/`, `components/` or `lib/` imports `next/font/google`, so the build makes no font network call. Verified 2026-11-11.

Original entry:

**Status:** logged 2026-11-01. Seen twice in about 12 CI builds: dispatch 41220647346 (live-journeys BUILD) and push 41233958370 (server-checks SC-BUILD). The same commits built fine in the other jobs.

**Evidence** (the sanitized build-log artifact): `app/layout.tsx — An error occurred in next/font: TypeError: Cannot read properties of null (reading '1') at next/dist/compiled/@next/font/dist/google/loader.js:122`, while loading `Noto_Sans_Devanagari`. At build time Next fetches the Google Fonts CSS. When Google answers with something unexpected (rate limit, a different CSS shape), the loader's regex finds no match and the build crashes. This is a network dependency in every build since BRAND-2, unrelated to the change being built.

**Proposal (needs a GO; it touches the BRAND-2 font setup):** self-host the fonts with `next/font/local`. The woff2 subsets go in the repo (Noto fonts are OFL), with the same CSS variables and `display: swap`. The build then makes no network call for fonts. BRAND2-PROBE budgets and LCP must be re-measured.

## ACTION-CATCH-1: admin screens await Server Actions in transitions without a catch

**Status:** logged 2026-10-31 (LOGO-P0b audit, docs/ops/LOGO_P0.md). Upload forms are fixed; the rest are not.

**Why:** an action call that throws (network, 413, server error) inside `startTransition` reaches the admin error boundary and the whole page shows "This page could not be loaded" — the LOGO-P0 failure mode.

**How (later):** a shared `safeAction()` client helper (the `guarded()` pattern of `components/admin/logos/logo-drawer.tsx`), adopted screen by screen, plus an offline gate that flags an unwrapped `await …Action(` inside `start(`.

## STORAGE-SVG-1: the store-rewards bucket accepts SVG

**Status:** logged by the architect, 2026-10-30 (EXAM-LOGO-1 ruling 6). Do not touch until scheduled.

**Why:** `storage.buckets.store-rewards` is public and its `allowed_mime_types` include `image/svg+xml`. An SVG served from a public bucket can carry script. The new `org-logos` bucket allows only `image/webp`, and every logo is re-encoded on upload (`lib/logos/logo-image.ts`).

**How (later):**
1. List the SVG objects in the bucket.
2. Re-encode them to PNG / WebP (or replace them).
3. A migration drops `image/svg+xml` from the bucket's allowed types.
4. Reuse the EXAM-LOGO-1 sniff-and-re-encode path for reward-image uploads (`app/admin/rewards/actions.ts`).

## CRLF-1 — line-ending normalisation (`.gitattributes`) — DONE 2026-10-26
**Done (architect GO 2026-10-26).**
- `.gitattributes`: `* text=auto eol=lf`, binary rules, `*.cmd` / `*.bat` / `*.ps1` CRLF; DRILL-1 SQL rules kept.
- `git add --renormalize .`: no index change (the index was already LF).
- 289 working-copy files rewritten CRLF → LF by script (blob hashes = index; content diff with `--ignore-all-space --ignore-cr-at-eol` empty); no checkout / reset / stash.
- The full offline list is now green locally, F2 T-09 and CI-SUPPORT C-10 / C-15 included. The "known local-only CRLF failure" exception is retired: a local failure of those gates is now a real failure.

## Also open

- **STAFF-REPORTS-1:** staff view of question reports.
- **ADMIN-CYCLE-1:** admin creation of exam cycles.
- **Pre-exam screen:** 11 px copy (F3 P2).

## PAY-LEGACY-RETIRE-1: retire the old payment functions (PAY-FULFIL-1 remnants) — REQUIRED before F9 (payments)

Logged 2026-11-11 (owner). `fn_verify_and_fulfill_payment` and `fn_process_payment_webhook` still exist in the DB.
F9-B (113 / 114) replaced them with `fn_fulfil_pro_order`, the one fulfil path. They are service-role only, fail closed
(106) and have no app caller. **Owner condition:** before payments go live (F9), drop them in a migration (backup →
dry-run → apply, with a rollback), after a grep shows no caller in the app, the scripts or other database functions.
Lower the SECDEF allow-list in the same change. Gate: the functions are absent, and the F9-B payment gates still pass.

## PRO-LOCK-SQL-1: the Pro lock inside the lesson evidence RPCs — REQUIRED before F9 (payments)

The COURSE-UX-1 RPCs `fn_lesson_quick_check_answer` and `fn_lesson_complete` (136 / 137) do not re-check the Pro
lock. The paywall switch is the app env `PAYMENTS_ENABLED`, which SQL cannot see. While payments are off nothing is
gated, so this is harmless. **Owner condition:** before payments go live (F9), add a database-side paywall switch and
refuse a locked lesson's quick checks and completion (and so its coins) for a student without Pro. Gate: real-role
negative controls. Source: architect audit of COURSE-UX-1 phase B, 2026-11-03.

## FLAGS-LIVE-FLAKE-1 — DONE 2026-12-01 (9b02c20, CLOSED by the owner): FLAGS-LIVE failed intermittently (FL-1 / FL-2)

**Done:** FLAGS-LIVE signs in as its own permanent QA identity `qa-flags@courage-library.test` (own `user_profiles` row,
never shared with the live-journeys payment gates); every failed FL-* prints a DIAG line with its SQLSTATE; local runs
never sign in (FL-5 / FL-6 only when CI=true). Proof: live dispatch 46696404008 — FLAGS-LIVE 5/5 while it ran fully
inside a PAY1-B4-LIVE window (the failing overlap before).
**Was:** logged by the owner, 2026-11-14 (SPEED-RULES-1: a flaky non-security gate does not block; fix separately).
Does not block a release.

**Evidence:** FL-2 (profile) failed in scheduled run 43538726425 (main 3352fbd); FL-1 (Memory Lock) failed in live
dispatch 43585885477 (main 4cae8d1). The push and dispatch runs on 3352fbd passed, and every local run (3, gate alone)
passed 5/5. `run-quiet` prints only the failing check id, so CI shows no reason.
2026-11-19: FL-2 failed again in live dispatch 44473227775 (main d54da39, PAY-1 B7; the only failing gate of the run).
Two local runs of the gate alone, against a production build of d54da39, passed 5/5. B7 released under SPEED-RULES-1.
Note: FL-2 writes `user_profiles` of the QA student, the same row the live-journeys job's pricing / payment gates touch
(adult confirmation), which supports the row-lock hypothesis.
2026-11-26: FL-2 failed again in live dispatch 45707751090 (main b87c343, ADMIN-MFA-LOOP-1 baseline, admin_mfa off; the
only failing gate of the run — live-journeys, db, dbfree and pages all green). Released under SPEED-RULES-1.
2026-11-26: FL-2 again in live dispatch 45815980065 (main ccfa60e, ADMIN-MFA-UX-1, admin_mfa off; again the only failing
gate — FL-2 failed in both of the last two admin_mfa-off dispatches). Released under SPEED-RULES-1.

**Hypothesis (not proven):** FL-1 and FL-2 write rows of the SHARED QA student (`user_mistake_vault`, `user_profiles`)
inside `safeBegin` (lock_timeout 3 s). In CI, the live-journeys job (and other gates) run at the same time with the same
QA student, so a held row lock times FLAGS-LIVE out. Locally nothing runs alongside.

**Fix (owner):** a separate QA user per CI job, or serialize FLAGS-LIVE after the journeys. First make every FL-* assert
report the returned / error code, so a CI failure shows why.

**Root cause (2026-11-26, read-only, LIVE-GREEN-1):** FL-2 collides with **PAY1-B4-LIVE** (live-journeys job). Each
PAY1-B4 chunk opens a rolled-back transaction whose FIRST statement is
`update user_profiles set adult_confirmed_at = … where id = <qa-student>` (scripts/live/test_pay1_b4.cjs, `chunk()`), so
the QA student's profile row stays locked for the whole chunk. FL-2's first statement updates the SAME row under
`lock_timeout = 3s` → it gives up while a chunk runs. Timing in the 7 latest live runs: both FL-2 failures (45707751090
at 22:02:27–22:02:41, 45543048434 at 04:07:44–04:07:58) fall fully inside a PAY1-B4 window (22:01:14–22:02:47,
04:06:46–04:07:59); the 4 runs without overlap passed; the one passing run with overlap (45748106913) touched only the
first seconds of PAY1-B4. Not shown by CI: the error code (run-quiet prints only "FL-2").
**Proposed fix (no loosening, owner to choose):** (a) a dedicated QA identity for the security shard's FLAGS-LIVE (owner's
"separate QA user per CI job"), or (b) serialize: run FLAGS-LIVE in live-journeys after the PAY1 block; plus (c) every
FL-* assert reports its error code (55P03 = lock).

## RLS-P6D-LOCK — DONE 2026-12-01 (cd1077a): SEC-HOTFIX-4 RLS P-6d failed in the nightly 45748106913

**Done:** P-6d's leaky-policy negative control runs on a dedicated test table (`zz_p6d_profiles`: user_profiles' columns + the
2 rows + its real read policies, created and dropped inside the rolled-back transaction) — no DDL on the live
user_profiles; same strictness; a failure prints `DIAG P-6d step=… code=…`. Live dispatch 46680925279: RLS 12/12.
**Was:** logged 2026-11-26 (read-only finding). P-6d runs `UPDATE user_profiles …` on another profile and
then `CREATE POLICY … ON public.user_profiles` (negative control) inside one transaction (lock_timeout 3 s). CREATE POLICY
needs an ACCESS EXCLUSIVE lock on the whole table, so it waits for every open transaction that touched `user_profiles` —
and everything queues behind it. Tonight RLS (shard db, 03:23:45–03:26:48) overlapped USERNAME-1-LIVE (shard dbfree,
writes `user_profiles.username`, to 03:26:01), the live-journeys JOURNEY and the admin page smokes. Likely the same
cross-job lock class as FL-2; not proven (CI hides the error code). Passed in the 6 other recent runs.
**Proposed fix (owner to choose; the check stays as strict):** run the leaky-policy negative control on a fixture table
(the P-6d fixture already exists) instead of the live `user_profiles`, or serialize RLS against the profile writers.

## P06-STABILITY: the BRAND2 P-06 front-end budget runs at its LCP limit

**Status:** logged by the owner, 2026-11-14.

**Why:** P-06 (`scripts/test_brand2.cjs`: "/" cold, Moto-G-class emulation, LCP ≤ 2.5 s, CLS ≤ 0.1, transfer ≤ 500 KB;
also on one lesson route via PERF-LESSON-1) has little margin. In local measurements main was about 2.37 s, and the
font experiments of the L-13 work came in at 2.51–2.77 s (2026-11-12/13). Small changes or a noisy runner can push
it over the limit.

**How:** measure the median and spread over several cold runs on CI and locally; then either win back margin on "/"
(LCP element, fonts, transfer) or make the measurement more robust (more runs, median / percentile). Do not just raise
the limit. Details to confirm with the owner.

## D-FULL: prevent (not only detect) a leftover schema-dump session

**Status:** logged by the owner, 2026-11-14 (possible future phase of BACKUP-RESILIENCE-1; not planned).

**Why:** `pg_dump` resets its own statement / lock / idle-in-transaction / transaction timeouts to 0, so its session
cannot be limited. Since D-detect (d519d1e), the backup FAILS when a session of the backup role is still in a
transaction started during the schema dump (xact_start window), and prints a pid-specific terminate statement for the
owner. Nothing ends such a session automatically.

**How (options):** a schema dump that does not run through `pg_dump`'s own session settings (e.g. a catalog-based dump
in short, limited transactions), or a server-side guard for the backup role. See `docs/database/MIGRATION_RUNBOOK.md`
§1.

## SEO-CANONICAL-1: /practice and /mock-tests canonicalise to the homepage

**Found 2026-11-15 (PAY-1 B2b part 2, read anonymously on production):** both pages are listed in the sitemap but their
`<link rel="canonical">` points to `/` (the site default), so search engines are told to index the homepage instead.
`/current-affairs` is self-canonical. Pre-existing; not changed by PAY-1 (owner rule: canonicals unchanged). The
anonymous smoke pins the current values (`scripts/smoke/anonymous-smoke.cjs`, PAY-1 block).

**How:** give both pages self-canonical metadata (`alternates.canonical`), then update the pinned values in the smoke.
Owner decision.

**Status: DONE 2026-11-15** (owner decision: self-canonical, kept in the sitemap). `constructMetadata({ canonicalUrl })` on
both pages; titles / descriptions unchanged; the anonymous smoke pins the self-canonicals.

## DESCRIPTIVE-LAUNCH-REVIEW: descriptive answers / guidelines exposure before the descriptive launch

**Owner, 2026-11-15 (PAY-1 B2b):** must be reviewed before descriptive writing launches. Today there is no exposure:
`descriptive_questions.model_answer_md` and `evaluation_guidelines_md` have no column grant for anon / authenticated,
and the table has 0 rows (read-only check on production, rolled back; PAY_1_DESIGN.md §9).

**Risk:** `services/descriptive.service.ts` selects `*` through the session client and always returns
`evaluation_guidelines_md` (`:205-206`). With the current grants that read fails. If a grant were ever added, the
guidelines (and any model answer) would reach students.

**How:** select explicit columns only; serve model answers / guidelines from the server after submission, behind
`canAccess` (Pro descriptive per the access policy); a gate that anon / the free student cannot read either column.

## ADMIN-KPI-COUNTS-1: two admin overview counts fail for staff (descriptive questions, institutes)

**Found 2026-11-15 by the PAY-1 146 statement replay (`scripts/live/test_pay1_revoke.cjs`, R-S):** as the QA admin, the
session reads `descriptive_questions` (`services/admin.service.ts:269`, `:1514`) and `institutes` (`:270`, `:1535`) are
refused (42501), with and without 146 — pre-existing, not caused by PAY-1. The admin overview KPI for those two counts
cannot show a number.

**How:** count them on the server (service role, read-only head count) or grant staff a count-only path; then drop the
two "pre-existing" lines from the replay report. Owner decision.

## CA1-FLAKE-1: CA1-TAXONOMY-LIVE failed once in CI (non-security, SPEED-RULES-1)

**Evidence:** run 43703568734 (main b19d71c, db shard) — CA1-TAXONOMY-LIVE FAIL, 1 fail line [CA1], 175 s. It passed in
run 43695445740 (same database state, 146 applied) and passes locally against production (2026-11-15). Not caused by
PAY-1 (the gate does not read the revoked tables). Does not block (non-security, intermittent).

**How:** reproduce with the failing check's detail (run-quiet withholds it; `--keep-log` on the next dispatch), then fix.

## CI-DB-SHARD-BUDGET: the db shard runs at its 40-minute limit

**Evidence:** run 43695445740 — cancelled at 40 min (PAY1-REVOKE-LIVE then moved to the security shard); run 43703568734
— finished in 39 min 45 s. Any new gate in that shard will cancel it again.

**How:** raise the shard's timeout or split it (a second db shard), keeping the order rules; owner / architect decision.

**Status: DONE 2026-11-15** (owner: move the lock-free gates + raise the cap). A balanced split needs CI-SPEED-1 phase 2
(docs/ops/CI_SPEED_1.md): the group writers share the QA exam's keys. Done instead: a new parallel `dbfree` shard with the 7
gates that write none of the group and never touch the QA exam row (≈ 6.5 min of 10), and the db shard's cap 40 → 52
(≈ 35.4 min, 68%). C-15 / C-19 updated, with a negative control for the QA-exam-row rule. The real split stays CI-SPEED-1
phase 2.

**CA1-FLAKE-1 update 2026-11-15: NOT a flake — root cause found.** CA1 failed in runs 43703568734 and 43711413328, both
after PAY1-REVOKE-LIVE moved to the parallel security shard (it passed in 43695445740, before the move). In verify mode the
revoke replay ran 146's rollback (GRANT / DROP + CREATE POLICY) and the R-V variant inside its transaction; a rolled-back
DDL keeps its lock until the transaction ends, so `attempt_answers` / `mock_sections` and the four content tables stayed
locked for ~3 min while parallel gates ran (CA1 aborted 58 s after the replay started). It would also stall real answer
saves. Fix: the replay runs DDL only with `--pre` / `--local`; verify mode uses the registered pre-existing refusals;
offline P3-15 (`scripts/test_pay1_b2b.cjs`) enforces it with negative controls.

## UX2A-TIMECAP-1: UX2A-LIVE hit its time cap once in the nightly run (non-security, SPEED-RULES-1)

**Evidence:** scheduled run 43781066650 (main d5debc8, 2026-11-16 06:03 IST, pages shard) — UX2A-LIVE exit 124 at its
240 s cap, 15 lines passed, 0 FAIL lines; every other job and shard green. It passed in dispatch 43720683127 (same code).
Time-cap flake: does not block.

**How:** if it recurs, compare its duration across runs (`--keep-log` is already on) and either raise its cap with the
measured time or split its page loop. The script contains the support e-mail, so the privacy hook refuses running or
reading it locally — investigate from CI or let the owner run it.

**Update 2026-11-18: not a flake. The run time has been creeping up.**
- **Run times:** in the last 15 dispatch and nightly runs, UX2A took 184–238 s when it passed, against its 240 s cap. 4 runs hit the cap: 43658756693, 43695445740, 43781066650 and 44168099476.
- **Logs:** the kept logs (CI artifact `gate-logs-*-pages`) have no per-check times. The capped runs stopped at different checks (after L-10, after L-12), so no single check hangs.
- **Local timing of the L-17 loop** (every sitemap URL, one after another, local build against production over the hotspot): 41 of the 73 URLs are exam-topic pages, and they take about 70% of the time (EXAM-TOPIC-PERF).

**Fix (ours, no cap raise):**
- L-17 fetches 4 URLs at a time, with the same checks per URL. Warm, locally: 377 s sequential against 97 s.
- Every UX2A result line now shows its own time and the gate's elapsed time, so a capped run shows where it stopped.

## FLASHCARDS-READ-1: the flashcard pages read tables students cannot read; a refused read shows an empty library

**Priority:** before the first deck is published. Today nobody sees it: production has 0 decks (2026-11-18, read-only).

**Evidence (read-only, production, 2026-11-18):**
- `flashcard_decks`, `flashcards`, `user_deck_progress` and `user_flashcard_reviews`: no SELECT grant for `authenticated` or `anon`, so their RLS read policies never apply.
- The library query run as a student or as anon is refused with 42501.
- `FlashcardService.getFlashcardDecks` (session client) treats the refused read as `[]`, so the library says "no decks" instead of failing. The deck page reads `flashcard_decks` the same way.
- B3 did not cause this. Card reviews go through `fn_submit_flashcard_review` (DEFINER, central check) and are unaffected.

**How:**
- Read decks, cards and progress server-side with the service role, gated by `canAccess('FEATURE','FLASHCARDS')`. Published rows only; progress is the viewer's own rows by `auth.uid()`.
- A refused or failed read shows an error state, never an empty list.
- Gate: a student sees a published FREE deck and its cards. With the switch on and FLASHCARDS PRO, a free student is refused beyond card 3. A read failure renders the error, not an empty library.

## LESSON-PERF-B3: B3 added one access round trip to every lesson page (P-06 lesson budget fails)

**Evidence:** dispatch 44168099476, LESSON-PERF (P-06, `/learn/…` QA lesson) failed on the first run with the B3 app.
It passed the night before (44009378598) on the pre-B3 app with 147 already applied.

Local A/B, 2026-11-18: the pre-B3 build (d5debc8) and the B3 build side by side against production, measured alternately on the same lesson, anonymous.

| Run | TTFB pre-B3 (median, n=15) | TTFB B3 (median, n=15) | P-06 LCP pre-B3 (median, n=4) | P-06 LCP B3 (median, n=4) |
|---|---|---|---|---|
| 1 | 140 ms | 517 ms | 1.81 s | 2.16 s (1 FAIL) |
| 2: B3 with `accessMany` in parallel with the page's reads | 57 ms | 463 ms | 1.36 s | 5.41 s (4 FAIL; hotspot noise) |
| 3: B3 with the cached anonymous answer (n=6 for P-06) | 48 ms | 47 ms | 1.25 s | 1.69 s (6/6 PASS; ranges overlap, 0.89–1.94 s against 0.94–1.71 s) |

**Cause:** with the lesson data cached, the pre-B3 page made no network call for an anonymous visitor. Access came from an env switch plus a session check with no I/O. B3 asks the central check (`fn_access_allowed_many`), which is one database round trip on every request. Running it in parallel (committed: the page now starts its session, practice and course reads next to the check) cannot hide it, because the other reads cost almost nothing.

**DONE 2026-11-18: the owner chose to cache the anonymous answer, with these conditions:**
- **What is cached:** only the access decision, only for a request with no `sb-*` cookie. The key is the lesson keys plus the paywall switch. The lesson body is never cached, and nothing is cached for a signed-in reader.
- **Same rule:** the cached answer comes from `fn_access_allowed_many`, called without a user, so it is exactly the live answer an anonymous visitor would get.
- **Invalidation:** every admin policy or switch action calls `revalidateTag(ACCESS_CACHE_TAG)`. Writes outside the app are covered by a 60 s fallback.
- **Fail-closed:** an error is never cached and falls back to the live check.
- **Code:** `lib/access/policy.ts` (`anonLessonAccess`).
- **Offline gate:** PAY1-B3 P4-08, with 8 negative controls.
- **Live gate:** LESSON-PERF-B3-LIVE (dbfree). It proves:
  - an admin flip reaches anonymous visitors on the next request;
  - a write outside the app leaves the anonymous answer cached while the signed-in student sees the change at once;
  - nothing is left behind.

  It runs only while the paywall is off, on the QA test lesson.
- **Not proven on production:** the "locks for anonymous" case itself, because it needs the switch on. The lock comes from the same database answer (`allowed`), which B3-M checks against the live rule with the switch on and off.

The budget was not raised.

## EXAM-TOPIC-PERF: exam-topic pages render slowly

**Evidence (local, 2026-11-18, UX2A-TIMECAP-1 analysis):**
- The sitemap has 73 URLs; 41 are `/exams/<exam>/<topic>` pages.
- Those 41 pages took about 70% of a sequential fetch of every sitemap URL: about 10 s each on a cold build, about 8 s each warm (hotspot).
- `/learn/…` pages warm average 1.4 s.

They are the bulk of UX2A L-17's time.

**How:** measure the exam-topic page's reads (`exam-topic.service`) and cache or batch them. The gate side is fixed: L-17 now fetches 4 URLs at a time.

## EMAIL-KYC-1: switch on the PAY-1 B5 transactional e-mail (owner setup)

**Status:** logged by the owner, 2026-11-19. Deferred until after launch. **Deadline: within 4 weeks of launch**, before
the first D7 expiry reminder can be due (the shortest plan is 3 months, so this leaves a safe margin).

**Until then:** Razorpay's own payment confirmation is the customer's receipt. The receipt is also listed in
Account → Billing. B5 code is deployed (migration 150, 2026-11-18) and stays off, so nothing is sent.

**Owner steps, in this order (DEPLOY-BEFORE-ACTIVATE):**
1. **ZeptoMail:** complete the account KYC / verification. Check that DKIM and the bounce record show "Verified" on
   `couragelibrary.in`, and send the DKIM record's name so it can be checked read-only.
2. **ZeptoMail:** create a new "app-mail" mail agent with its own Send Mail token (owner E2; the auth e-mails keep their
   own agent).
3. **Zoho:** create the `qa@couragelibrary.in` alias (owner E1: QA-account and test-mode e-mails go there).
4. **Vercel (production):** set `ZEPTOMAIL_TOKEN` (the app-mail token), then `EMAIL_APP_ENABLED=true`.
5. **GitHub:** the repository **variable** `EMAILS_URL=https://couragelibrary.in/api/cron/emails` exists since
   DOMAIN-CUTOVER-2 (the workflow refuses any other value). `CRON_SECRET` is shared with the reconcile job. Set the
   repository variable `PAYMENTS_EMAILS_ENABLED=true`.

**Check after step 5:** run the `payments-emails` workflow once by hand. It must answer 200 with counts only. A QA
purchase in test mode must deliver one receipt to the QA inbox.

**Related:** EMAIL-DNS-FIX-1 (SPF `+all`, the `0 mx.couragelibrary.in` record) should be done before launch.
See PAY_1_DESIGN.md §13.

## SMOKE-MOCK-LINK-1: the anonymous smoke never checks a mock-test page

**Status:** logged in DOMAIN-CUTOVER-2, 2026-11-22. One of the 3 prod-smoke warnings (same 3 before the cutover:
push runs 44943743707, 44949725266; run 44959814213 on the apex).

**Warning:** `VACUOUS: no mock link on /mock-tests — /mock-tests/[id] not checked`.

**Cause:** a smoke matcher, not the site. For an anonymous visitor `/mock-tests` links each mock as
`/auth/login?next=/mock-tests/<id>/take`; the smoke looks only for a bare `href="/mock-tests/<uuid>"`. The detail page
`/mock-tests/<id>` answers 200 on the apex.

**How:** take the id from either link form (bare or the `next=` target), then check `/mock-tests/<id>` (200, renders,
self-canonical). Add a negative control. Not a release blocker.

## SITEMAP-CA-1: published current-affairs articles and date pages are missing from the sitemap

**Status:** logged in DOMAIN-CUTOVER-2, 2026-11-22. Two of the 3 prod-smoke warnings (pre-existing, see
SMOKE-MOCK-LINK-1).

**Warnings:** `VACUOUS: no current-affairs article in the sitemap` and `… no current-affairs date page in the sitemap`.

**CLOSED 2026-11-22 (SITEMAP-CA-1 phase).** The first guess above was wrong. **Root cause:** production holds **no Current
Affairs article in any status** (all 7 CA tables have 0 rows, read-only count, ref-locked). The sitemap read was correct
and simply empty. The `/current-affairs` "Recent days" strip is a fixed calendar (`pastDays`), not content: its date
pages answer 200 with "Nothing published for <date>". CA-7.4's 3 production DRAFTs (plus one mixed-batch test article)
were deleted by that suite's own Group 8 cleanup by design (its report: baseline 0 → peak 4 → restored 0).

**Done anyway (hardening):** CA URLs built by a pure function (`lib/seo/ca-sitemap.ts`) that re-checks the isolation
rule (PUBLISHED + pointer + published version); lastmod from the published version; date and month pages only for days
with such an article; a 40,000-article cap; every sitemap read logs one structured warning on error (source + code
only) and the rest still renders; the swallowed `catch (error)` now logs (LINT-SITEMAP-1 closed). Gate
`scripts/test_sitemap_ca1.cjs` (CI offline list), 20 negative controls.

**The two smoke warnings stay** (`VACUOUS`, correct) until the first Current Affairs article is published. They turn
into passes by themselves then; no smoke change needed.

## SEO-HTML-LANG-1: `/hi` is served with `<html lang="en">`

**Status:** logged in SEO-1, 2026-11-22. Low–medium (Google reads hreflang and the text; Bing and screen readers use
`lang`). `/hi` already has its own canonical, hreflang (en / hi / x-default) and `og:locale hi_IN`.

**Cause:** the one root layout (`app/layout.tsx`) owns `<html lang="en">` for every route. A per-locale `lang` needs a
second root layout (route groups with their own `<html>`) or a request-time locale read, which would make the cached
landing pages dynamic. Not a metadata fix; a small layout restructure.

**How:** give `/hi` (and `/hi/learn/…`) a root layout of their own with `lang="hi"`, keeping PERF-HOME-1 caching; gate
that `/hi` renders `lang="hi"` and `/` keeps `lang="en"`.

## SEO-MOCK-PAGES-1: mock-test detail pages need their own metadata before they are indexed

**Status:** logged in SEO-1, 2026-11-22. `/mock-tests/<id>` answers 200 for a visitor but carries the site's default
title and description (duplicate across every mock), so SEO-1 marks it noindex (`lib/seo/private-routes.ts`).

**How:** a per-mock title / description (name, exam, sections, duration), self canonical, then remove `/mock-tests/:id`
from the noindex list (keep `/mock-tests/:id/:path*` — take, result, leaderboard), list published free mocks in the
sitemap, and update the SEO-1 gate. Pairs with SMOKE-MOCK-LINK-1.

## PERF-EXAM-HUB-TBT-1: `/exams/ssc-cgl` blocks the main thread ~400 ms on a phone (INP risk)

**Status:** logged in SEO-1, 2026-11-22. Lab, phone profile (390 × 844, 4× CPU slowdown), three runs: total blocking
time 363 / 404 / 486 ms; LCP 1.35–3.3 s; CLS 0. Desktop 0 ms. `/`, `/hi`, `/exams`, a lesson: under 270 ms.

**How:** profile the exam hub's client bundle (hydration of the hub sections) and defer or split what is not above the
fold. Field data (CrUX / Search Console Core Web Vitals) once the domain has traffic.

## SEO-DESC-47: the site default description is 202 characters

**Status:** logged in SEO-1, 2026-11-22 — an owner text decision (#47, pinned by UX2A L-16), not changed by SEO-1.
Search results cut near 160, so SEO-1's `seoDescription()` now ends the meta tag at a word with "…" (the source text is
unchanged). The default only shows on pages without their own description (most are now noindex).

**Owner choice:** a ≤ 160-character version of #47 (then update UX2A L-16), or keep it clamped.

## SEO-INDEXNOW-1: IndexNow for Bing (optional)

**Status:** logged in SEO-1, 2026-11-22 — reported, not built. IndexNow needs a public key file at the site root and a
POST to the IndexNow endpoint whenever a page is published or removed. The key file is trivial; the ping belongs in
the publish paths (lessons, exam modules, Current Affairs) and is an outbound call from server code, so it is a small
feature of its own, not a config change. Bing imports the sitemap from Search Console anyway, so the gain is faster
recrawl of new pages only. Revisit once publishing is frequent (Current Affairs).

## DRIFT-1C-NAV-1: two failing checks in the DRIFT-1c feature-quarantine suite (gate not in the CI list)

**Status:** logged in NAV-1, 2026-11-22 (owner: investigate later). `node scripts/test_drift1c_features.cjs` fails 2 of 46
checks; the gate is not in the CI offline list, so nothing ran it. Both failures predate NAV-1 (the code they read was not
changed by NAV-1):
- "NAV battles link gated in the UX-1b shell": its regex expects the old `visibleItems` body (`!i.flag || flags[i.flag]`);
  the function also handles `unlessFlag` since F2. NAV-1 Stage B also removed the header "Learn" menu that held Battles.
- "NAV admin sidebar hides /admin/adaptive and /admin/live-tests when off": the admin sidebar moved to `lib/admin/nav.ts`
  (ADMIN-UX-1) and the check still reads the old place.

**How:** re-point both checks to the current sources (rules kept), decide whether DRIFT-1c belongs in the CI list, add it
if so.

## BRAND-LOGO-UPLOAD-NAV-1: the admin logo upload no longer changes the site headers

**Status:** logged in NAV-1, 2026-11-22 (owner note). Since NAV-1 the visitor header and the student shell always show the
final logo suite (`public/brand/courage-library-logo-suite`, spec: never recoloured or redrawn). The admin "header logo"
upload (HOME-1 brand assets, `lib/brand/brand-assets.ts`) still drives the footer lock-up and the `/brand/icon/[size]` route,
but no longer the headers. Decide later: retire the header-logo upload setting, or keep it for the footer only and relabel it.

## NAV-TODAY-MOCK-1: the centre "Today's mock" button should open today's free daily mock directly

**Status:** logged in NAV-1 Stage B, 2026-11-22 (owner decision: spec §2 — link directly to today's free daily mock, the
Mocks list only when there is none). Shipped with the fallback for now: the button opens `/mock-tests`, which shows
today's daily mock first.

**Why not now (no reliable server-side source without a change):**
- There is no schedule record: "today's daily mock" is inferred from a naming convention on `mock_templates` (slug ending
  `-daily-<weekday>` in IST, plus heuristics such as `test_type = daily` / `ssc-cgl-daily*`) inside
  `AssessmentService.getStudentMockDashboardData` (a heavy per-user read) and the admin daily program.
- It depends on the student's exam selection; a student who follows several exams has several daily mocks and no rule
  for which one the button opens. "Free" is a separate access-policy decision (MOCK_TEST tier).
- Resolving it in the shell would add a database read to every page (UX-1b U-5: the shell makes no DB query); a resolver
  route (`/mock-tests/today`) is a new route (out of the NAV-1 spec scope).

**Proposed:** (1) a real schedule — e.g. `daily_mock_schedule(exam_id, date, mock_test_id)` written by the admin daily
program (DB change: full MIGRATION_RUNBOOK cycle), or at least one pure, tested `todaysFreeDailyMock(userId, now)` resolver
shared by the dashboard; (2) an owner rule for several followed exams (the primary exam / the first unattempted); (3) a
small route `/mock-tests/today` that resolves on tap (no shell read) and redirects to that mock, else `/mock-tests`;
(4) point `TODAYS_MOCK_HREF` there and extend NAV-1 N-17 (+ a negative control).

**Update 21 Dec 2026 (LEARN-CANONICAL L2, owner):** the phone bar's centre button is gone (bar = Home · Learn · Practice ·
Mocks · More) and `TODAYS_MOCK_HREF` with it. The one-tap entries are now Home's "Take Mock Test" card and the Mocks tab,
both `/mock-tests` (pinned by LEARN-CANONICAL-L2 L2-12). Step (4) becomes: point the Home card at `/mock-tests/today`.

## EXAM-UX-LIVE-1: the live-test player gets the EXAM-UX-1 layout

**Status:** logged in EXAM-UX-1, 2026-11-22 (owner decision: "shared parts now, layout later").
`components/live-test/live-test-player-client.tsx` already uses the shared EXAM-UX-1 parts: the question palette (one
legend with counts, filters with counts, no "Go to question no."), the submit confirmation and the cl-* state colours.
Its own screen still has the old layout. Not in it yet: the 100dvh column (top bar 60 / 54 · tabs 52 / 44 · question ·
action bar 68 / 64 + safe area), the phone action bar with icons, the palette bottom sheet, the amber → red timer and the
lighter watermark.

**Done when:** the live player uses the same layout as the mock player. Re-point EXAM-UX-1 X-1…X-8
(`scripts/test_exam_ux1.cjs`) to cover both players, add a live fixture to `scripts/live/test_exam_ux1_pages.cjs`, and
keep the live engine gates unchanged.

## EXAM-LANG-1: question language toggle in the exam player (future work from EXAM-UX-1)

**Status:** logged in EXAM-UX-1, 2026-11-22, as future work. The spec's top bar leaves room for an EN | हिंदी question
language switch. It needs one published version per language (BILINGUAL-1 / LANG-VERSIONS-1) and a rule for which
language an answer is recorded against, so it is a separate phase. Nothing ships for it now.

## RESULT-REATTEMPT-1: show "Re-attempt" on the result page only when a new attempt is actually allowed

**Status:** logged in RESULT-UX-1, 2026-11-23 (owner decision: hidden in this phase). `startOrResumeAttempt` refuses a
new attempt once a normal mock has a submitted one; a daily mock allows one attempt per day. A Re-attempt button for a
normal mock would always fail, so the jump bar and the phone bar show none today.

**Done when:** the result loader returns a server-decided `canReattempt` (daily mock not yet taken today, or a future
retake rule), the jump bar shows "Re-attempt" (existing start route) and the phone bar shows it next to "Review N
mistakes", only then. Gate: RESULT-UX-1 R-9 (today: "Re-attempt shown" is a negative control) re-pointed with both states.

## RESULT-UX-FOLLOWUPS-1: small items found in RESULT-UX-1

- **Spelling:** the spec copy says "Practise"; the UXFIX1 X-10 rule keeps ONE spelling ("Practice") in public copy, so
  the page says "Practice". Owner to confirm, or change the rule and the copy together.
- **Section time limits:** `mock_sections.duration_minutes` is now read; where it is empty the ideal pace is the mock
  duration ÷ total questions. Worth filling for mocks with real section timers.
- **Takeaways:** the loader still builds the F4 `takeaways` (no longer shown; "Your next 3 steps" replaced them). Remove
  them with F4-01…F4-03 once nothing else reads them.
- **Rank / percentile:** shown only from the existing real-cohort standing (n ≥ RANK_MIN_COHORT); otherwise the muted
  note. No new ranking logic (spec §6).

## FOOTER-FOLLOWUPS-1: items found in FOOTER-1 (report only, no change made)

**Status:** logged in FOOTER-1, 2026-11-23 (owner decision 10).

- **The account address in other places:** the Organization JSON-LD (`lib/landing/organization-jsonld.ts`), the Pro
  e-mail templates (`lib/email/pro-templates.ts`, `lib/email/pro-email-server.ts`), `content/support.ts` and
  `content/landing.ts` (`SHELL_COPY.supportEmail`) still use the account / owner address. The footer no longer does
  (`lib/site/footer-config.ts` `contactEmail: null` until the owner chooses a public address). Decide one public
  contact address and point all of them at one config value.
- **Pages without a footer:** the root `app/not-found.tsx` and `app/error.tsx` render outside both shells (no header,
  no footer). Decide whether they get THE public footer.
- **Dead code:** `components/landing/landing-enhancements.tsx` (a fixed bottom bar) is imported by no page; UX-IMP-1
  (`scripts/test_ux_imp1.cjs`) and a comment in `app/globals.css` still name it — remove all three together.
- **Owner inputs pending:** a public contact e-mail and the active social account URLs (`config/site.ts`
  `siteConfig.links` — the footer icons and the JSON-LD `sameAs` read the same values). Each stays hidden until set.
- **Admin footer-logo upload:** the footers now show the official logo-suite lockup (like the headers since NAV-1);
  the admin "footer logo" upload no longer changes any page (same as BRAND-LOGO-UPLOAD-NAV-1 for the headers).
- **Links the old footer had that the owner's columns do not:** CNTS, Pricing, Practice / Mistake drills. Add them to
  a column only if the owner wants them back.

## NIGHTLY-2026-12-10 — two reds on main ac7c02e9 that do not reproduce (run 48511463277)

- **security shard:** FLAGS-LIVE FL-1 failed with `42P01`. Main's gate, run alone at 10:12 UTC, passed 5/5. The Memory Lock
  add inside it also works in a rolled-back transaction. The gate contains no name-based catalog lookup, so the cause is
  unknown.
- **live-journeys:** F9-PRICING crashed after 2 s with 0 summary lines (`CRASH:UNKNOWN`, error text withheld in CI).
  Main's gate, run alone, passed.
- SIGNIN-REDESIGN-1 (ac7c02e9) changed no database or gate file.
- **Both are security or payment gates, so they block under SPEED-RULES-1.** If either fails again in the next dispatch,
  stop and investigate. Do not classify it as flaky.

## TYPES1-CLOSE-WINDOWS — X-1 cannot run on Windows (local only)

`scripts/test_types1_close.cjs` X-1 passes all 977 file paths to `types1-select-audit.cjs` on one command line. Windows
caps a command line at 32,767 characters, so spawnSync fails with ENAMETOOLONG and X-1 reports "select audit did not run
fully". It passes on CI's Linux runners (dispatch 48484241036). Fix: pass the file list through stdin or a temp file.

## CI-FLAG-PARITY (169 Q-5b, 2026-12-12 — owner): CI server feature flags ≠ production

**What:** production sets `MEMORY_LOCK_ENABLED` and `PROFILES_ENABLED` to `"true"` (`wrangler.jsonc` vars); the CI
`next start` (with-server in the live jobs) sets neither, so `/memory-lock` and `/settings/profile` return their
`notFound()` 404 in CI (dispatch 48831150245, CONTENT-PURGE-169-LIVE Q-5b). CI therefore never tests those pages as
production runs them. CONTENT-PURGE-169-LIVE Q-5b now reads the same flags from the server env (on → 200, off → 404).
**The task (no action yet):** decide how the CI server's flags should follow production (one source for both, or a
gate that compares them), so the flag-gated pages are tested in their production state.

## QA-NON-FIXTURE-STUDENT (169 Q-5b, 2026-12-12 — owner): no CI account proves a normal student never sees QA fixtures

**What:** the only signed-in student in CI is the QA student, who is meant to see the QA fixture exam (dispatch
48831150245: "QA exam name" on /mock-tests and /mistakes). Anonymous pages are checked (no QA marker), but no gate
signs in as a normal, non-QA student, so nothing proves a real student's pages never show a QA fixture mock or question.
**The task (no action yet):** a CI-only non-fixture student account (CAPTCHA-safe session like the QA ones) and a gate
that checks its student pages for the QA fixture markers.

## TYPES-B4-FALSE-PASS (2026-12-17, owner): a gate that passes without a database

**What:** `scripts/test_types1_b4.cjs` B4-5 looks only for FAIL lines of `scripts/types1-select-audit.cjs`. Without
credentials (a worktree has no `.env.local`) the audit stops with ENV_MISSING, prints no FAIL line, and B4-5 says PASS.
B4-4 also fails on main (B-CURRICULUM-MAPPING is no longer in TYPES1_ESCAPES.json). The file is not in the CI list.
**To close:** B4-5 must require the audit's own summary line and exit code; re-point or retire B4-4. Not blocking.

## DRILL-PYQ-TAG (2026-12-17, owner): the past-paper tag is missing in mistake drills

**What:** IMPORTER-POLISH-B shows "PYQ · SSC CGL 2026 · 22 Oct · Shift 2" in practice, Memory Lock, results and the Mistake
Vault, but not while a mistake drill is taken or on its result.
**To close:** show `PastPaperTag` (`components/questions/past-paper-tag.tsx`) on both drill screens; the text comes from
`loadPastPaperTags` (`lib/questions/versions-server.ts`). Never in a timed mock. Not blocking.

## IMPORT-MORE-CONFIRM (STEP3-ALIGN, 2026-12-17 — owner: low priority): "Import more" clears without asking

**What:** after a finished import, "Import more" in step 3 of the bulk importer clears the page at once, while "Start over"
asks first (`components/admin/questions/start-over.tsx`). Low priority: the batch is already imported, so no work is lost.

**The task:** decide whether "Import more" uses the same question; if so, change the rule A-06 of `scripts/test_step3_align.cjs`
(it pins "Import more" as the one button that clears without a question).

## KNOWLEDGE-SANITIZER-PERF (PAYLOAD-CAP-80K, 2026-12-17 — owner) — RELEASED bae51cb4

**What it was:** cleaning and checking a hostile guide was quadratic: a paste of 90,000 characters (the largest the guard lets
through) cost 18–33 s locally, against the Worker's 30 s of CPU. Staff-only (`/admin/knowledge/write`).

| Step | File | Worst case before (90,000 characters) | Now |
|---|---|---|---|
| Code-fence regex | `exam-knowledge-importer.service.ts` | 4.4 s (fence + newlines) | < 0.1 s |
| Citation marks, never closed (clean + detect) | `ai-citation-sanitizer.ts` | ~6 s (`【1†` repeated) | < 0.1 s |
| Spaces before a mark or bracket (two regexes) | `ai-citation-sanitizer.ts` | ~19 s (one mark + spaces) | < 0.1 s |
| Markdown links | `mdx-security-scanner.ts` | ~9 s (only `[`) | < 0.1 s |
| Component list | `mdx-security-scanner.ts` | 0.35 s (all different names) | < 0.1 s |

**Output unchanged:** gate KNOWLEDGE-SANITIZER-PERF runs the current code next to the approved files of before
(`scripts/fixtures/knowledge_sanitizer_perf/`): all fixtures, 200 generated guides (English + Hindi) and random hostile
inputs (40,000 in CI; 400,000 checked once with `--inputs=400000`). The comment on `refuseOversizedRawInput` in the
validator still calls the cleaner super-linear: that file was left byte-identical on purpose.
**Release:** RELEASED bae51cb4 (2026-12-17, main + production, deploy 50074733993), 21,271 KiB. Its live check is the final
dispatch of the train, after PAGE-AUTH-REDIRECTS (or a fully green nightly on that exact commit).

## ARTICLE-RENDER-LINK-PERF (KNOWLEDGE-SANITIZER-PERF, 2026-12-17 — owner; not in that lane)

**What:** `components/exams/exam-mdx-article-renderer.tsx:51` (`renderInlineMarkdown`) has the same slow link pattern,
`\[[^\]]+\]\(([^)]+)\)`. Measured locally on the regex alone: 79,000 `[` characters in one paragraph take ~6 s. A guide like
that passes the five checks (it holds nothing unsafe), so opening its draft or page would be slow. Only staff can save one.
**The task:** the same fix pattern (`lib/text/next-index.ts`: remember the next closing bracket), identical rendered output on
every guide fixture, and a time gate with the old pattern as its control. Check the bold, italic and code alternatives of the
same regex as well. The file is bundled for the browser: no regex lookbehind.

## DESCRIPTIVE-INSTITUTE-GRANTS (PAGE-AUTH-REDIRECTS, 2026-12-17): the descriptive, institute and flashcard pages cannot read their tables

**What:** in production `authenticated` has no SELECT grant on `user_descriptive_submissions`, `submission_evaluations`,
`descriptive_questions`, `evaluation_rubrics`, `institutes`, `institute_batches`, `batch_memberships`,
`batch_curriculum_assignments` and `flashcard_decks` (read-only catalog check, 2026-12-17). The RLS policies exist, but the
grants do not, so these pages always look empty, also for staff: /descriptive, /institutes, /flashcards and the faculty
queue. No data is exposed (the gap fails closed) and the batch and submission tables are empty today.
**The task (no action yet):** before any of these features is launched, decide on the grants in a reviewed migration, and
show a read error as an error instead of an empty page. /faculty/* already works without them: the guard asks the database
functions and reads only the user's own batch ids with the service role.

## WORKER-SIZE-WATCH (2026-12-17, owner): the Worker is close to its size cap

**What:** the deployed Worker is 21,271 KiB at bae51cb4, against the WORKER-SIZE cap of 22,528 KiB (1,257 KiB left). Each lane of
the 17 Dec train added 2–50 KiB.
**The rule:** every lane reports its Worker size (WORKER-SIZE in the deploy, or a local OpenNext build before the push) next to
the cap. Above 21,800 KiB a lane stops for the owner's review before it pushes. The gate and the cap stay as they are.

## LIVE-FLAKE-C3 (2026-12-17, owner): EXAM-CATEGORIES-LIVE C-3 hit a lock timeout (55P03)

**What:** in the final live dispatch 50102567258 (main 3492b39a), EXAM-CATEGORIES-LIVE C-3 failed with sqlstate
[C-3=23505, C-3=55P03]: of the four slug clashes it expects to be refused with 23505, one waited past the 3 s lock_timeout
(LIVE-LOCK-SAFETY) instead. C-3 writes `exams` (an insert with a category slug, the rename of qa-syllabus-test) and
`exam_categories` inside its rolled-back transaction; another session held a lock on one of those rows. C-1, C-2 and
C-4 of the same run passed; the gate passed in every earlier dispatch and nightly. Not caused by PAGE-AUTH-REDIRECTS
(no SQL, no exam code).
**The task (no action yet):** find the lock holder: a parallel live gate that writes `exams` (the db shard is serialized,
but live-journeys / dbfree / security run beside it), or an admin session in production. If it recurs: name the
statement in the C-3 detail (which of the four), and retry the chunk once on 55P03 as `scripts/db/live-safety.cjs` says,
instead of failing on the first lock timeout.
**Root cause (NIGHTLY-RED-1219, 2026-12-20):** it recurred in nightly 50554881931 (7ed5dfb3). The lock holder is
PAY1-REVOKE-LIVE (security shard, parallel to shard db). C-3's `update exams set slug = 'railway' where slug =
'qa-syllabus-test'` needs FOR UPDATE (exams.slug is UNIQUE); PAY1-REVOKE's QA fixture mock (`_qa-mock.cjs`: exam_cycles /
mock_templates on the QA exam) holds FOR KEY SHARE on that row for its ~2 min transaction. Over 15 ci-gates runs
(17–20 Dec) the 2 runs where EXAM-CATEGORIES started before PAY1-REVOKE ended failed, the 13 others passed. Not an admin
session; no CI-DB-WAIT breach. A retry on 55P03 would not help (the lock lasts ~2 min), so none was added.
**Fix — BUILT on branch fix/nightly-red-1219 (local, not pushed):** C-3 renames a probe exam it inserts itself inside the
chunk's rolled-back transaction (same trigger, same 23505); LIVE-ISOLATION I-8 pins that no live gate in any shard
updates exams.slug / id except on its own probe (3 negative controls). Proof after release: the next green nightly
(NIGHTLY-AS-DISPATCH, no live dispatch). Gap behind it: LIVE-ISOLATION-CROSS-SHARD.

## LIVE-ISOLATION-CROSS-SHARD (2026-12-20, owner; from NIGHTLY-RED-1219): no check compares db-shard gates with parallel shards

**What:** CI-LEAN-2's CONFLICT_MAP (`scripts/ci/test_ci_lean2_db_shards.cjs` D-3) only compares gates of the db-group
shards (db, dbtail) with EACH OTHER. LIVE-ISOLATION (`scripts/ci/test_live_isolation.cjs`) I-2 / I-4 only look at gates
OUTSIDE db / dbtail, and only at direct writes. Nothing compares a db-shard gate with live-journeys / dbfree / security /
pages, which run beside shard db, and nothing tracks implicit row locks: a foreign-key insert takes FOR KEY SHARE on the
parent row (e.g. the 8 qaFixtureMock gates outside db — PAY1-B2A / B2B / B6 / REVOKE / PUBLIC-READS, FLAGS-LIVE,
QF1-DB, QBKEY1 — all hold it on the QA exam row for their whole transaction). That is how EXAM-CATEGORIES-LIVE C-3
vs PAY1-REVOKE-LIVE passed every offline check and showed up only as an intermittent red (LIVE-FLAKE-C3). I-8
(NIGHTLY-RED-1219) closes only the one known case: exams key updates.
**The task (no action yet):** extend the isolation check to every concurrent pair of units: for each parent row the
parallel-shard gates key-share-lock (the QA exam, QA conducting body, exam categories, QA topics / subjects via
_qa-mock / _qa-course), fail when a db / dbtail gate updates a key column of, deletes, or `select … for update`s that row.
Candidates to check first: EXAM-CATEGORIES-LIVE C-3's `exam_categories` slug rename (`defence`), any delete of QA
fixture parents in the db shards. Offline only; no gate weakened.

## ONBOARD-1 Phase A (#119 / #120 as amended 2026-12-19, mockup #127) — 177 APPLIED 2026-12-19 10:43:50Z; release in progress

**What:** the 2-step setup replaces the F0 wizard: exam (search, category chips, up to 3, first = main, "Coming soon" exams
can be picked; desktop side panel with drag / "Make main") or "Not sure yet" (qualification + state stored only, D8; "Decide
later" finishes with no main exam, Q4) → medium (English / हिंदी, content only, D1; the automatic public name is shown). No
skip (D2): every sign-in lands on /onboarding until it is completed (server state, no device cookie; the OAuth callback now
uses postLoginTarget too). Start screen `/onboarding/start` (D7: Daily Mock → 10-question topic test → lesson → exam page,
honest notes; Veer placeholder in one component). Dashboard "Pick your exam" while there is no main exam.
Usernames: migration 177 — animal + 4 digits (5 on collision, D3), the D5 impersonation list (contains for 5+ letters, start /
whole word below), the D6 starter list, allow-list (badminton), 30-day hold (D4), reports + force rename (DB only; admin UI is
Phase C). `shit`, `randi`, `porn` became whole-word only (they blocked Ishita, Harshit, Randive, Pornima…).
**Gates:** ONBOARD-1 (offline, 12 tests + 8 negative controls; replaces ONBOARDING-F0), ONBOARD-1-LIVE (dbfree, 39 PASS lines
in CI; local cycle green incl. all 100,000 four-digit animal names SQL = TS), USERNAME-1 / USERNAME-1-LIVE / F8 PF-02 updated
(USERNAME-1-LIVE reads the ledger: 134 rules before 177, 177 rules after).
**Applied:** 177 on production 2026-12-19 10:43:50Z (354 ms; backup pre-177-apply-2026-12-19T10-41-53-resilient verified 100 %, TLS
clean). Catalog delta = the local apply exactly (50 objects, 0 differences); the 9 non-test accounts unchanged (counts + md5s);
ONBOARD-1-LIVE 39 PASS, USERNAME-1-LIVE 5/5 (R-3: the taken-name check now borrows a name valid under 177 — every existing
aspirant_ name has a 6-digit run, refused before the taken check), SECDEF ratchet 8/8, types --check OK. F0 allow-list entry removed.
**Was open, in order:** (1) owner "go DB": CI-DB-WAIT, backup `pre-177-apply --resilient`, one TLS check, dry run,
ONBOARD-1-LIVE `--pre` + USERNAME-1-LIVE `--pre`… then apply 177, verify, ledger, gates without `--pre`, types `gen-types
--check` (= the hand edit), SECDEF allow-list: drop the F0 `fn_save_onboarding` entry only — max stays (177 replaces it 1 for 1;
the ratchet note after the apply says "lower max", which does not apply to a replacement). (2) Owner screenshot approval of
the 5 screens, phone + desktop (#127 second approval; fixture shots sent 19 Dec, offline 230/230 + 4 server-checks modes green). (3) "release" after NIGHTLY-RED-1218 (push frozen): Worker size,
offline list, server-checks, one live dispatch (DB + auth).

## ROLLBACK-CHAIN-PROBE-SAFE (owner 2026-12-20, from RBAC-RB): the probe must never write rollback files after a DB failure — BUILT 27 Dec in CI-HYGIENE-1, local on ci/ci-hygiene-1; ships on "release"
**Status:** OPEN. **Why:** on 20 Dec `scripts/db/rollback-chain.cjs --probe --local=54329 --write` lost its connection to the
local copy mid-run and still wrote "ALL-LATER" `-- ROLLBACK-CHAIN:` lines into 20 older rollback files (restored from HEAD;
`--check` 106 files / 0 problems). **Fix:** fail closed — any connection or query error during the probe ends the run with a
non-zero exit and writes NOTHING; `--write` applies the results only after every file was probed on one live connection
(compute all first, write once at the end; or write to a temp copy and swap). Gate: a negative control that kills the
connection mid-probe and proves no rollback file changed. Also find out why the local server stopped (not investigated).

## ADMIN-ROUTE-BUDGET (owner 2026-12-20, from RBAC-RB): first-load JS caps for admin routes
**Status:** OPEN. ROUTE-JS-BUDGET (`scripts/ci/route-js-budget.cjs`) caps student routes only; admin routes are excluded,
so a new admin page gets no cap. **Today:** `/admin/team` 125.5 KiB gzip (production build of `feat/rbac-rb`, 20 Dec;
`/admin/access` 118.1, `/admin/system` 120.7). **Do:** extend the budget to admin page routes (same rule: caps only go
down, raising one is the owner's decision; a new admin route must get a cap in its own change), record today's sizes.

## RBAC-RB — Settings › Team & roles + migration 180 (owner brief + "Draft it" 2026-12-20; mockup #127; design docs/auth/RBAC_FIX_DESIGN.md §13)
**Status:** **180 APPLIED 2026-12-22 22:01Z (23 Dec 03:31 IST)** — owner "go DB" on main ceb74fa4 (184 applied, team MFA flag ON).
Order: CI-DB-WAIT → RBAC-180-LIVE `--pre` on production ALL PASS (9 checks, AAL2-FIXTURE clean) → backup
pre-180-2026-12-22T22-00-35-resilient (199 tables, manifest verified 100%, 0 own sessions left) → TLS clean (GitHub, Cloudflare,
Supabase; Vercel removed 22 Dec) → dry run OK → APPLIED + ledger. Verify (production, one at a time): RBAC-180-LIVE 5/5 (6 s),
SECDEF-RATCHET 8/8, SECDEF-S2-1 7/7, RBAC-178-LIVE 26/26, RBAC-SWITCH-LIVE 19/19, EXAM-INTAKE-E2-LIVE 18/18; types regenerated
(+ the 2 functions only). Next: push on "release" → deploy + smoke → STOP for the owner's "owner OK" → ONE full dispatch with
admin_mfa=true, every gate matching its pin.
**Before the apply (owner 2026-12-23):** rebased on ceb74fa4; RBAC-180-LIVE acts as team only through
scripts/live/_qa-aal2-session.cjs (Q-13 row: converted), the Owner is a stub inside the rolled-back transaction (--pre / --local),
never the real one; after apply on production / CI it runs R-1, R-2 (non-Owner callers), R-7 (Admin reads none), R-8. Local
copy (pre-184 backup + 184 + flag ON): --pre, post-apply (+ --project-mode), rollback round trip, NCs (rolled back → refused;
an anon-grant variant → FAIL) all as expected. 180 added to EXAM-INTAKE-E2-LIVE L-0a. Migration 180 = two Owner-only reads (`fn_team_overview`, `fn_team_find_account`, exact match only); every write
is a 178 writer. Allow-list 149 → 151 with every pin updated. The old-checks cleanup migration moves to **181**.
**Gates:** RBAC-180 (offline), RBAC-180-LIVE (local restore test passed; joins the CI live job in the apply change),
RBAC-RB (offline), RBAC-RB-PAGE-LIVE (pages shard, CI only: QA admin / staff 404, student / anon not the page).
**Apply change (DONE 23 Dec):** remove the two pending_migration markers, `APPLIED_180 = true` in scripts/test_rbac_180.cjs,
`npm run db:types`, narrow TYPES-1:C-RBAC-RB-180 to `fn_team_role_save` (or give its p_role_id / p_description DEFAULT NULL
in a later migration), add RBAC-180-LIVE to ci-gates.yml / live-gate-caps.json / ci-speed1-gate-pin.json / the CANON list.
**Owner 2026-12-20:** screens approved (fixture shots, phone + desktop); decisions 1–4 below CONFIRMED; Cycles → exams.edit;
before the apply re-run RBAC-180-LIVE `--pre` (its stub domain changed .invalid → example.org after the restore test); after
the push PAUSE for the owner's "owner OK" (Settings › Team & roles signed in), then ONE live dispatch.
**Decisions taken while building (confirmed):** presets can be edited but not archived (the QA admin / staff are
preset members CI relies on); one role per member in the UI; test accounts are refused by the page (find), not by
`fn_team_member_set`. `loadPickerMeta` now also accepts knowledge.edit / knowledge.review (the "before R-B" note below).
**Cycles (owner 2026-12-20, DONE):** the cycle writes (create / update / status toggle) now need `exams.edit`, the key the
Cycles page opens with (were `mocks.edit`); both presets hold it; gates ADMIN-DATA-1, ADMIN-DRAFT-EXAMS, ADMIN-UX-5,
CYCLE-AI-PREFILL re-pinned.
**Machine note (→ ROLLBACK-CHAIN-PROBE-SAFE):** the rollback-chain probe (`--probe --local=54329 --write`) lost the local server mid-run on 20 Dec and
wrote wrong ROLLBACK-CHAIN lines into 20 older rollback files; restored from HEAD (only those lines differed), `--check`
106 files / 0 problems; cause of the local server stop not investigated.

## RBAC-FIX R-A + 179 (owner GO 2026-12-20; design docs/auth/RBAC_FIX_DESIGN.md §12) — app checks by permission + DB switch
**Status:** 179 APPLIED 2026-12-20 12:15:05Z (owner "go DB + release"; backup pre-179-2026-12-20T12-11-10-resilient,
verified 100%; TLS clean; RBAC-SWITCH-LIVE --pre ALL PASS on production; dry run OK). First --pre (11:4x) was refused by
179's own preflight (retired schema, 94 vs 90) — fixed in b4e5f84b, reproduced and proven locally. R-A push follows; one live
dispatch after the owner's signed-in /admin check. Post-apply gates (local, one at a time): RBAC-SWITCH-LIVE, RBAC-178-LIVE,
RLS 12/12, SECDEF-RATCHET 8/8, SEC-HARDEN-167-LIVE 32/32, PAY1-B3-LIVE, GAP2-4A 13/13 (retry after a hotspot connection
drop), PUBLISH-CONFIRM-LIVE, EXAM-LOGO-1-LIVE, EXAM-INTAKE-E1-LIVE, SINGLE-SOURCE-LIVE; EXAM-INTAKE-E2-LIVE 17/18 before the
push (L-1a compares with origin/main). Two gates pinned pre-179 behaviour and were fixed after the apply (owner "go"):
RLS P-7 picked the oldest account as its "student" — that is the Owner, who rightly reads every row (probe accounts are
now on no team); SEC-HARDEN-167-LIVE RD-2 pinned fn_jwt_is_admin_or_staff in the topics staff read (now questions.view).
Types regenerated from live: identical to the committed file. Release 32920357 deployed; owner /admin check OK. Live dispatch 50631466351 RED: SEC1D-LIVE L-05 and
SMOKE-ADMIN-PAGES still expected the QA admin to open /admin/payments (owner-only payments.view since R-A → now 404 + negative
controls); RBAC-SWITCH-LIVE hit its 300 s cap in the dbfree shard (runner round trips ~6x local: RBAC-178-LIVE 149 s CI vs 25 s
local) and the shard's 15-min limit cut off PAY1-B3-LIVE and CONTENT-PURGE-169-LIVE. Fix-forward: the matrix batches each
cell's setup/teardown (60 → 28 s local, same 18 checks), runs alone in live-serial (cap 600 s, job 20 min); dbfree 20 min.
**Closed 2026-12-21:** after fix-forward 3 (main + prod 5f90c194) the live **dispatch is green: 50741116319** (0 FAIL lines);
the release freeze is lifted.
fn_has_permission cost (owner check, local restore + 178 + 179): STABLE SECURITY DEFINER; 145/145 policy calls wrapped
(SELECT …), 0 bare; per statement 1 call (staff) / 2–6 (student) on 87–732-row tables — once per statement, not per row.
**Gates:** RBAC-179 (offline), RBAC-RA (offline), RBAC-SWITCH-LIVE (live, dbfree shard; Staff / Admin presets keep every
row and right they have today except the intended changes in §12). The QA identity script now ensures team presets.
**Follow-ups:** ~~Cycles page uses `exams.edit` while its save actions use `mocks.edit`~~ — DONE in RBAC-RB (saves → exams.edit). `app/(site)/admin/payments/page.tsx` comment
"admin only" is stale (owner-only now). `docs/payments/PAY_1_DESIGN.md` still describes the QA admin seeing the payment
pages. **Owner-only pages have no signed-in CI coverage** (owner decision 2026-12-20: the QA admin is an
Admin-preset member, so payments, premium, Library Pro and access/pricing render only for the Owner): the owner checks
them signed in after each release that touches them. **180 cleanup must handle the `retired` schema:** `retired.taxonomy_aliases` (GAP2-4c) keeps 4 policies on the
`fn_jwt_is_admin_or_staff()` shim (179 narrows the shim to `fn_is_team()`; 179 switches `public` only — found by the
production `--pre` refusal 2026-12-20, 94 vs 90; local restores have no `retired` schema). Drop those policies or the
table before the shims go. ~~Before R-B (custom roles): `lib/admin/exam-picker-list.ts` loadPickerMeta's any-of list lacks `knowledge.edit` /
`knowledge.review` (a knowledge-only role would see QA exams in the Knowledge pickers; the presets are unaffected).~~ DONE in RBAC-RB.
Next: R-M (MFA switch), then R-B (Team & roles page, mockup approved #127), then 180 cleanup.

## RBAC-FIX (owner decisions 2026-12-20; design docs/auth/RBAC_FIX_DESIGN.md) — R-A part 1: migration 178 team access model
**Status:** 178 APPLIED 2026-12-20 07:00Z (backup pre-178-2026-12-20T06-57-08-resilient, verified 100%); nothing reads it yet (the R-A app release and 179 switch over). Step 0 verdict: not
exploitable (`user_metadata` decides nothing).
**What 178 adds:** permission catalog (61 keys, 11 owner-only = `lib/auth/permissions.ts`), 5 built-in presets, members, the
single Owner (the owner's real admin account, holding a verified authenticator; never the QA admin), guard triggers,
7 SECURITY DEFINER functions (allow-list max 137 → 144), backfill from `app_metadata` (read, never changed).
**Gates:** RBAC-178 (offline, 8 checks + 21 negative controls), RBAC-178-LIVE (dbfree shard; R-1..R-12; the Owner-flow, DDL
and rollback blocks run only with `--pre` or `--local`). Local restore test 2026-12-20: pre, apply, rollback round trip,
4 negative controls each failing only its target. PINNED-GATES-1: SECDEF-RATCHET, PUBLISH-CONFIRM-LIVE A-1 and
EXAM-LOGO-1-LIVE A-1 (live SECDEF total), EXAM-INTAKE-E2-LIVE L-0a (migration list) and the 11 offline SECDEF-total pins
updated in the same release.
**Next:** app release R-A (`lib/auth/access.ts`, every guard by permission, sidebar, G4) → 179 generated policy switch (one
live dispatch, Staff-preset page check) → R-M MFA flag (QA_ADMIN / QA_STAFF TOTP secrets in ci-live first) → 180 cleanup
→ R-B "Team and roles" UI after the owner's mockup (#127).
