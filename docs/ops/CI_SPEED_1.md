# CI-SPEED-1 — sharded live gates, per-suite caps, fail-fast pages

Architect ruling: 2026-10-29. The interim live-gates limit (45 → 60 min) is replaced by this design.

## Measured baseline

**Dispatch 40919071379** (mig/125, 5f4c0ec, ubuntu-24.04):

| Part | Time |
|---|---|
| live-gates job | 45 min (setup + build ≈ 2 min; 41 gates in sequence ≈ 43 min) |
| live-journeys job | 10 min of gates |

The per-gate seconds are recorded in `scripts/ci/live-gate-caps.json` (`measured`).

## a. Shards (one matrix job, `live-gates`, 4 shards)

Each shard has its own runner, local server, QA session cache and time limit.

| Shard | Gates | Gate time (measured) | Limit |
|---|---|---|---|
| **db** | 15 | ≈ 25 min | 40 min |
| **security** | 13 | ≈ 12 min | 25 min |
| **pages** | 9 | ≈ 7 min | 20 min |

**CI-DB-SHARD-BUDGET (owner 2026-11-15).** The db shard had grown to 37.7 min of gates and ran at its 40-min limit (run
43695445740 was cancelled at 40 min; run 43703568734 took 39 min 45 s). A balanced split of the db shard is NOT safe without
the phase-2 changes below: 31.4 min of its gates write the shared object group and almost all share the QA exam's keys. So:

| Shard | Gates (now) | Job time (measured / estimated) | Limit | Use |
|---|---|---|---|---|
| **db** | 22 + probe | ≈ 35.4 min (estimated from run 43703568734) | 52 min | ≈ 68% |
| **dbfree** (new) | 7 + probe | ≈ 6.5 min | 10 min | ≈ 65% |

`dbfree` holds the DB gates that write none of the group AND never touch the shared QA exam row (`qa-syllabus-test`):
SITE-MEDIA, SITE-GALLERY, SITE-MEDIA-NO-EMAIL, USERNAME-1, PAY1-B1, PAY1-B2A, PAY1-B2B. EXAM-CATEGORIES-LIVE (renames the QA
exam inside its transaction) and LOGO-UX1-E2E (writes the QA exam's logo) look group-free but stay in db. C-19 enforces both
rules for every gate outside db, with a negative control for each.

`live-journeys` (≈ 10 min, limit 45) is unchanged and still runs in parallel.

- **Expected wall-clock:** ≈ 27 min (the db shard + build), down from 45. **The ≤ 25 min target is not met yet;** see "Residual" below.

### Isolation: why these shards cannot interfere (LIVE-LOCK-SAFETY)

Every live write happens inside a rolled-back transaction with `lock_timeout = 3 s`. Two shards can therefore only interfere by holding a lock that the other one waits on for more than 3 s. That would make a gate fail; it can never commit data.

The shared object group was mapped from the catalog (read only, 2026-10-29). Its writers contend on these keys:

| Lock / key | Taken by |
|---|---|
| advisory `exam_syllabus:<exam>` (the QA exam) | `fn_syllabus_create_draft` / `publish` / `import_draft` / `seed_legacy_gd_draft`, `fn_syllabus_intake_import`, `fn_taxonomy_merge_nodes` |
| unique index "one PUBLISHED per exam + cycle + tier" (QA exam) | every gate that publishes a QA-exam fixture version |
| advisory `taxonomy-scope:<parent>` | trigger `trg_guard_master_tree`: every `canonical_taxonomy_nodes` insert / update |
| advisory `node_lesson:<node>`, `prompt_template:<type>`, `exam_course_launch:<exam>`, `exam_note:…` | the lesson / prompt / launch / note RPCs |
| `CREATE TRIGGER` on `exam_syllabus_nodes` (SHARE ROW EXCLUSIVE) | SYLIMPORT1 I-9; it blocks every insert into that table |

- **db shard:** every gate that writes this group, serialized exactly as before. The isolation is by serialization.
- **security and pages shards:** only gates that are catalog / authz / read-only, or that write rows no other gate touches and that share none of the keys above:
  - QB-KEY-1 writes its own questions;
  - SECDEF-S2-1 writes battle rooms;
  - ADMIN-D1-D2 writes discussion rows;
  - FLAGS-LIVE takes per-user locks for the QA student. These were already parallel with live-journeys before this change.
- **One recorded exception:** CA3 writes only the committed QA lesson document, and no other live gate writes it.

**Proof in CI.** Offline gate `scripts/ci/test_ci_scripts.cjs` **C-19** scans the scripts of every gate outside the db shard. It looks for writes to the group's tables and for calls to the group's lock-taking RPCs. Any hit fails the gate unless it has a recorded exception. The negative control moves SYLIMPORT1 into the security shard and must be caught.

## b. Fail-fast

**Per page.** `scripts/smoke/signed-in-smoke.cjs` gives each page one 30 s budget (load + required element), where it used to allow 120–180 s. The suite stops at the **first** failing check.
- `--all` keeps going, for local diagnosis only.
- The page gates SEC1C, SEC1D, UX2A, UX2B and BRAND2 have no wait above 30 s.

**Per suite.** `run-quiet --caps scripts/ci/live-gate-caps.json` sets every live gate's cap:
- the formula is 2.5 × measured (+ 60 s for re-fixtured gates, + 70 s for the ISR re-check), with a minimum of 120 s and a maximum of 900 s;
- a gate without a cap is refused (fail closed).

**Checked by C-19:**
- both live jobs use `--caps`;
- every gate has a cap;
- an uncapped gate is refused (negative control);
- CI never sets `SMOKE_NEGATIVE_CONTROL` or `--all`.

**Negative control (local, 2026-10-29).** `SMOKE_NEGATIVE_CONTROL=1` makes the `/admin/questions` expectation impossible. The admin-pages smoke then fails in < 2 min; the result is in the CI-SPEED-1 report.

**Before.** On a0acfc0, two broken smoke expectations × 180 s per page × 3 smoke runs pushed the job past 45 min.

## c. Limits

- **C-15** pins live-gates per shard: db 40 · security 25 · pages 20. These are about 1.5 × the measured shard time.
- The other jobs are unchanged.

## Outcome (dispatch 40996314259, 2026-10-30)

All 3 shards green on the first run:

| Shard | Time |
|---|---|
| db | 28 min |
| security | 15 min |
| pages | 8 min |

- Wall-clock ≈ 30 min (was 45). The architect accepted ≈ 27–30 min.
- CI-SPEED-1 is closed. Phase 2 below is **DEFERRED to the backlog** (ruling 2026-10-30).

## Backlog: CI-SPEED-1 phase 2 (deferred)

The db shard is the floor: about 25 min of serialized gate time. To reach ≤ 25 min wall-clock with margin, it has to be split, and that needs gate-internal changes:

1. Each syllabus-writing gate builds its **own exam** inside its transaction, instead of sharing `qa-syllabus-test`. That removes the shared advisory lock and the publish-index key.
2. SYLIMPORT1 I-9 provokes its mid-import failure **without DDL** (no `CREATE TRIGGER`), so `exam_syllabus_nodes` is no longer table-locked.
3. Profile GAP2-4A (≈ 5 min) and RLS (≈ 3 min): many sequential round trips.

With 1 and 2 done, the db shard can be split into syllabus / taxonomy and lesson / course shards of about 13 and 12 min.

## CI-LEAN-2 — the db shard cut in two sequential shards (owner, 2026-12-10)

**Problem (BACKLOG DB-SHARD-TIME-CAP).** The db shard had grown to 36 gates. On dispatches 48254829448 and 48337563627 it
hit its 52-minute cap. Pinned gate time: about 57 min.

**Measured per-gate seconds.** The larger of two jobs that hit the cap: 148163655989 (its `PASS  NN s` summary) and
148469099987 (gate start times). Two gates have no complete CI measurement, so their caps are pinned:
QUESTION-SUBTOPIC-MAP-LIVE (still running after 84 s when the job was cancelled) at 240 s, and
TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (added 2026-12-09) at 180 s. The numbers live in
`scripts/ci/test_ci_lean2_db_shards.cjs` (`MEASURED`). `live-gate-caps.json` is unchanged.

**Why the two shards are not parallel.** Every live write runs in ONE rolled-back transaction per gate with
`lock_timeout = 3 s`, so it holds its locks until the gate ends. Two gates that take the same lock, or write the same
rows, must never run at the same time. The conflict map below links 32 of the 36 gates into one connected component of
about 53.6 min. All of a component must run in shards that never overlap, so **no split into two parallel shards of
≤ 35 min exists** without putting conflicting gates side by side. The only gates outside the component are the
QA-session probe, EXAM-NOTE-PROMPT-1-LIVE, SYLLABUS-MAP-B3-READER-LIVE and EXAM-INTAKE-E2-LIVE (about 3.7 min together).
Phase 2 above (own exam per gate, I-9 without DDL, fixture subjects under a per-gate parent instead of the root) is still
what a parallel split needs.

**The layout.** The old list is cut in two halves that run one after the other. The order is exactly the old one.

| Shard | Job | Gates (in order) | Pinned gate time | Expected job | Timeout |
|---|---|---|---|---|---|
| db | live-gates (matrix, parallel with dbfree / security / pages) | QA-SESSION-PROBE, RLS, GAP2-4A, READERS, SYLIMPORT1, SYLIMPORT1-SCOPE-CONTROLS, CA1-TAXONOMY-LIVE, CA2-INTAKE-LIVE, CA4-LESSONS-LIVE, LESSON-PROMPT-2-LIVE, EXAM-NOTE-PROMPT-1-LIVE, CA5-COURSES-LIVE, CA7-LIVE, LAUNCH-MODE-1-LIVE, INTAKE-ASSIST-1-LIVE, PUBLISH-IMPACT-LIVE, PUBLISH-CONFIRM-LIVE, EXAM-LOGO-1-LIVE, TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE, EXAM-CATEGORIES-LIVE | 1943 s = 32.4 min | ≈ 34.9 min | 45 |
| dbtail | live-gates-tail (needs live-gates: starts after db has finished) | QA-SESSION-PROBE, COURSE-UX-1-LIVE, SYLLABUS-MAP-B1-LIVE, SYLLABUS-MAP-B2-LIVE, SYLLABUS-MAP-B3-READER-LIVE, SINGLE-SOURCE-LIVE, EXAM-INTAKE-E1-LIVE, EXAM-INTAKE-E2-LIVE, TEST-CONTENT-155-LIVE, ADMIN-QA-EXCLUDE-LIVE, PATTERN-INTAKE-P1-LIVE, MOCK-SAFETY-LIVE, SECTION-CHOICE-GROUP-LIVE, SYLLABUS-ALIAS-GUARD-LIVE, MOCK-MEDIUM-LIVE, QUESTION-SUBTOPIC-MAP-LIVE, TAXONOMY-MERGE-FK-CLASSIFIED-LIVE, SEC-HARDEN-167-LIVE, LOGO-UX1-E2E | 1981 s = 33.0 min | ≈ 35.5 min | 45 |

"Expected job" adds 150 s of set-up and teardown (128 s measured before the first gate). That leaves at least 30 %
headroom under 45 min. Each shard keeps its own build, NET-PROBE, DB-SESSIONS-PRE / POST, QA-session probe and log scan.
live-serial (FEEDBACK-1-LIVE) and the nightly alert also wait for live-gates-tail. The tail job is named
`live-gates (dbtail, 45)`, so the nightly skip counts it; it now needs ≥ 5 green shards.

**Cost.** The live run's wall-clock is about db + dbtail ≈ 63 min (two sequential jobs of about 31 min). That is more
than the single 52-min job, which no longer fit.

**Order constraints kept.**
- The old db list's relative order is unchanged (db, then dbtail, in exactly the old order).
- Every shard starts with QA-SESSION-PROBE.
- FEEDBACK-1-LIVE runs alone after every live job (live-serial needs live-journeys, live-gates and live-gates-tail).
- Every live job stays behind the live queue and the nightly skip.
- Group writers stay out of dbfree / security / pages (C-19, with db and dbtail both allowed).

### Conflict map (object group → gates that write or lock it)

| Group | Objects | Gates |
|---|---|---|
| SYL-QA-EXAM | advisory `exam_syllabus:<qa-syllabus-test>` (create_draft / publish / import_draft / intake_import / map_import / exam_intake_import), the one-PUBLISHED-per-exam index, the QA exam's `exam_syllabus_versions` / `exam_syllabus_canonical_mappings` | RLS, GAP2-4A, READERS, SYLIMPORT1, CA1, CA2, CA4, INTAKE-ASSIST-1, PUBLISH-CONFIRM, SYLLABUS-MAP-B1, SYLLABUS-MAP-B2, SINGLE-SOURCE (LIVE-REAL-ROW-WRITES: its drafts moved from SSC CGL to the QA exam), EXAM-INTAKE-E1, TEST-CONTENT-155 |
| ESN-TABLE | `exam_syllabus_nodes` (any exam): SYLIMPORT1 I-9 `CREATE TRIGGER` (SHARE ROW EXCLUSIVE) blocks every insert | SYLIMPORT1 + RLS, GAP2-4A, READERS, CA1, CA2, CA4, INTAKE-ASSIST-1, PUBLISH-CONFIRM, SYLLABUS-MAP-B1, SYLLABUS-MAP-B2, SINGLE-SOURCE, EXAM-INTAKE-E1, TEST-CONTENT-155 |
| TAX-ROOT | advisory `taxonomy-scope:root`: a root SUBJECT inserted (`trg_guard_master_tree`) | SYLIMPORT1-SCOPE-CONTROLS, CA1, CA2, LESSON-PROMPT-2 (LIVE-REAL-ROW-WRITES: C-1's own QA_FIXTURE subject), INTAKE-ASSIST-1, SINGLE-SOURCE, EXAM-INTAKE-E1, TEST-CONTENT-155, SYLLABUS-ALIAS-GUARD, PATTERN-INTAKE-P1 |
| TAX-SUBJECT | advisory `taxonomy-scope:<existing subject>`: TOPICs under a real / QA subject (`_qa-course` qaTopic, the run-fixture parent, the first subjects by name), `fn_taxonomy_merge_nodes` | GAP2-4A, READERS, SYLIMPORT1, CA4, CA7, QUESTION-SUBTOPIC-MAP, TAXONOMY-MERGE-FK-CLASSIFIED, SEC-HARDEN-167, TAXONOMY-MERGE-QA-FIXTURE-GUARD |
| LESSON-QA | the QA lesson `qa-number-system-concept-lesson` and QA node lessons (`node_lesson:<node>`, `learning_documents` / `document_versions`), `prompt_templates` LESSON | GAP2-4A, READERS, CA4, LESSON-PROMPT-2, CA5, CA7, TEST-CONTENT-155 |
| LAUNCH-QA | the QA exam's `exam_course_launches` (`exam_course_launch:<qa exam>`) | CA7, LAUNCH-MODE-1 |
| PROGRESS-QA | the QA student's `user_lesson_progress` / `lesson_reading_sessions` / quick-check rows | CA5, PUBLISH-IMPACT, PUBLISH-CONFIRM, COURSE-UX-1 |
| PATTERN-QA | the QA exam's `exam_cycles` / `exam_patterns` / `pattern_sections` / `exam_selection_stages` / `mock_templates` / `mock_tests` | PATTERN-INTAKE-P1, SYLLABUS-MAP-B1, MOCK-SAFETY, SECTION-CHOICE-GROUP, MOCK-MEDIUM, SEC-HARDEN-167 |
| EXAM-ROW | the `exams` row of qa-syllabus-test (logo override, slug rename, the e2e override COMMITTED by LOGO-UX1-E2E) + `conducting_orgs` fixture bodies | GAP2-4A, READERS, EXAM-CATEGORIES, EXAM-LOGO-1, LOGO-UX1-E2E |
| QUESTIONS-QA | questions / question versions on the QA exam and QA topics, and QA_FIXTURE-topic questions on SSC CGL (MOCK-SAFETY; the GAP2-4A / READERS negative controls) | GAP2-4A, READERS, CA1, MOCK-SAFETY, MOCK-MEDIUM, QUESTION-SUBTOPIC-MAP, SEC-HARDEN-167, TAXONOMY-MERGE-QA-FIXTURE-GUARD |
| QA-USERS | `user_profiles` / `auth.users` of the QA users | RLS, ADMIN-QA-EXCLUDE |
| PROMPT-EXAM_NOTE | `prompt_templates` EXAM_NOTE | EXAM-NOTE-PROMPT-1 |
| (read only) | no write | QA-SESSION-PROBE, SYLLABUS-MAP-B3-READER (master outlines), EXAM-INTAKE-E2 (catalog + the published CGL read model) |

**Gate.** `CI-LEAN-2-DB-SHARDS` (`scripts/ci/test_ci_lean2_db_shards.cjs`, offline list) pins all of the above:
- D-1 coverage: each gate once, none dropped or duplicated, the probe first;
- D-2 order: db then dbtail replays the old list exactly; live-serial waits for every live job;
- D-3 conflicts: no group in two shards that can run at the same time (same matrix job, or no `needs` path between the
  jobs);
- D-4 budget: ≤ 35 min of pinned gate time per shard, ≥ 15 % headroom, timeouts ≤ 52, caps unchanged;
- D-5 sequential: one with-server list per shard, nothing in the background, dbtail after the db job;
- D-6 set-up steps in each shard;
- D-7: 11 negative controls;
- D-8 reports the component size and fails if a parallel split ever becomes possible.

**Measured (first dispatch after release).** Dispatch 48484241036 on main e74a4c20 (2026-12-10) was green on the first
attempt, with no reruns.

| Job | Real job time | Timeout | Headroom |
|---|---|---|---|
| live-gates (db, 45) | 31 min | 45 | 31 % |
| live-gates (dbtail, 45) | 25 min | 45 | 44 % |
| live-gates (security, 27) | 20 min | 27 | 26 % |
| live-gates (dbfree, 10) | 8 min | 10 | 20 % |
| live-gates (pages, 20) | 8 min | 20 | 60 % |

- db matched its ≈ 30.9 min estimate.
- dbtail came in about 6.5 min under its ≈ 31.5 min estimate, because two gates now have real CI times instead of their
  pinned caps: QUESTION-SUBTOPIC-MAP-LIVE (14/14) and TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (8/8). LOGO-UX1-E2E also
  passed.
- `MEASURED` in the gate still holds the pinned caps for those two gates. Replace them with measured seconds after the
  second dispatch.

**Open.** DB-SHARD-TIME-CAP closes after two consecutive dispatches with both shards ≥ 15 % under their cap. One of the
two is done (48484241036).

### SEC-HARDEN-167-LIVE joins dbtail (2026-12-10, migration 167)

SEC-HARDEN-167-LIVE (`scripts/live/test_security_hardening_167_live.cjs`) runs in dbtail after
TAXONOMY-MERGE-FK-CLASSIFIED-LIVE and before LOGO-UX1-E2E (OLD_DB_ORDER keeps that position). It has never run in CI,
so its cap (240 s) is pinned as its time; dbtail grows from 1741 s to 1981 s (33.0 min of gates, ≈ 35.5 min per job,
inside the 45-min timeout with 15 % headroom). Conflict groups: TAX-SUBJECT (its QA_FIXTURE topic via qaTopic),
PATTERN-QA (a QA fixture mock on the QA exam, cycle year 2054) and QUESTIONS-QA (QA questions on the QA exam, the 166
bank topic and its own active copy of the QA exam). It acts as a synthetic student, so it holds no advisory lock of the
permanent QA student. `--pre` (before 167 is applied) also updates the 4 QA `auth.users` rows inside its rolled-back
transaction — run it locally only, never beside RLS / ADMIN-QA-EXCLUDE-LIVE (QA-USERS).

### TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE joins db (2026-12-10, migration 168)

TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE (`scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs`) runs in the **db**
shard, after EXAM-LOGO-1-LIVE and before EXAM-CATEGORIES-LIVE (OLD_DB_ORDER keeps that position; EXAM-CATEGORIES-LIVE
stays the last db line, the anchor of the C-19 / D-7 negative controls). Not in dbtail next to
TAXONOMY-MERGE-FK-CLASSIFIED-LIVE: dbtail is at 1981 s and + 240 s would pass the 35-min shard budget (D-4). db and
dbtail never run at the same time, so the conflict groups are the same wherever it sits. It has never run in CI, so
its cap (240 s) is pinned as its time; db grows from 1703 s to 1943 s (32.4 min of gates, ≈ 34.9 min per job, inside
the 45-min timeout with 15 % headroom). Conflict groups: TAX-SUBJECT (topics A / B / F via qaTopic +
`fn_taxonomy_merge_nodes`) and QUESTIONS-QA (one QA question on A and one on the fixture topic F, QA exam). `--pre`
(before 168 is applied) replaces `fn_taxonomy_merge_nodes` inside its rolled-back transaction — run it locally only,
never beside a gate that merges (CA1-TAXONOMY-LIVE, CA2-INTAKE-LIVE, SINGLE-SOURCE-LIVE, SYLLABUS-ALIAS-GUARD-LIVE,
QUESTION-SUBTOPIC-MAP-LIVE, TAXONOMY-MERGE-FK-CLASSIFIED-LIVE).
