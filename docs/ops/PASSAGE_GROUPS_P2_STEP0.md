# PASSAGE-GROUPS P2 — Step 0 (read-only report)

**Status: ANSWERED (27 Dec 2026).** The owner answered all 8 questions (§9).
- The lesson-embed fix is approved as its own lane (LESSON-EMBED-SERVABLE, §1.2).
- The P2a build may start after that fix is pushed. 192 is applied later, on the owner's "go DB".
- Nothing in P2 is built yet. Migration number reserved: **192**.

- P1 is live: main and production efa44f5f, 190 applied 26 Dec 2026 (record in `PASSAGE_GROUPS_STEP0.md` §10.4a).
- The owner has 23 sets / 115 questions waiting.
- The approved design is the mockup (rule 127), tabs "P2 · Mock, desktop", "P2 · Mock, phone", "P2 · Solution" and
  "P2 · Revise & practice", plus the decisions in `PASSAGE_GROUPS_STEP0.md` §9.
- Read on origin/main f901a337. The code, migrations and gates were read in three parallel passes; the claims this report
  rests on were then checked again in the code.

## 0. Summary

- **One gap P1 missed, worth a small fix before P2** (§1.2): lesson question embeds (`services/learning/reference-catalog.ts:34`)
  treat any current published question as servable. They check neither the servable function, time-sensitive, nor the
  passage. A set question embedded in a published lesson would show to students and the public **without its passage**,
  with its answer and explanation. A staff member has to embed it, so it is unlikely, but it is real. Time-sensitive
  questions have had the same gap since before P1.
- **Recommendation: do NOT lift `fn_qf_version_is_servable` in P2a.**
  - Lifting it opens every servable-gated function at once: the Memory Lock add (a client RPC that takes any question id),
    the drill, battles and the practice answer check. That happens before those screens can show a passage.
  - Instead, P2a lets sets into **mocks only**: the mock guard trigger and the builder accept a set when its passage version
    is published and current, and the set is whole.
  - P2b lifts servable for practice, Mistake Vault, drill and Memory Lock, and adds an explicit passage exclusion for battles
    and adaptive. Daily 10Q is a separate path; see §1.1.
- **No attempt column is needed** (§4). An attempt already pins the question version, and 190 makes a version's passage link
  and a published passage text unchangeable.
- **Size is the tightest constraint** (§5.3). The console route has **52 B** left under its cap and the result route **66 B**.
  P2 needs a named cap raise for each.
- **Phases** (§6):
  - **P2a:** 192 builder, mock guard, console, result and solution, the Mistake Vault list and detail, and the lesson-embed fix.
  - **P2b:** practice (whole sets), drill, Memory Lock, the servable lift, and the battle / adaptive exclusions.

## 1. Student read paths that P1 blocks, and what P2 opens

Students never read question content with their own session:
- 146 revoked SELECT on question_versions, question_options, mock_questions and mock_tests;
- 167 revoked questions from anon.

Every read below runs as service_role or inside a SECURITY DEFINER function. The passage tables (RLS on, no policy, no
anon / authenticated grant) **stay closed to students in P2**. The passage reaches the screen through a service-role embed
on `question_versions.passage_version_id` (a foreign key, 190:104). P2 needs no new policy and no new grant.

### 1.1 The paths

| Path | Entry | Guard today | Session | P2 |
|---|---|---|---|---|
| Mock builder (full, sectional, live) | `fn_mock_build` (163:165, SECDEF), `fn_mock_eligible_counts`, `fn_mock_section_counts` | servable function | service_role RPC | **P2a:** set-aware build (§3) |
| Any write into a mock (builder, admin picker, adaptive, Daily 10Q) | trigger `fn_qf_guard_mock_question_version` | servable function | — | **P2a:** accept a set question whose passage version is published and current. Whole-set check at publish (§3.3) |
| Mock console | `assessment.service.ts:1423` (mock_questions → question_versions) | upstream (the trigger) | service_role | **P2a:** embed the passage (§2) |
| Result and solution | `assessment.service.ts:1684, 1982`; `result-view-client.tsx`, `question-review-card.tsx` | upstream | service_role | **P2a:** same embed |
| Live test runner and result | `live-test-runner.service.ts:202`, `live-test-result.service.ts:123, 360`, its own player (`live-test-player-client.tsx:457`) | upstream | service_role | **Open question 4:** P1 Step 0 §4 kept live tests single-question. Recommendation: sets stay out of live tests in P2, refused in the runner like choice groups (§3.3) |
| Daily 10Q | `current-affairs-daily-quiz.service.ts:118` (SQL pool), writes at :358, :502; the trigger | app filter + servable | direct pg / service_role | **Report (decision):** current-affairs questions never carry a passage. The filter at :118 stays; nothing to open. The trigger change in P2a does not open it, because the pool filter runs first |
| Topic practice | `lib/practice/server.ts` (`servableByTopic` :112, `loadPracticeQuestions` :170); answers via `fn_check_practice_answer` | app filter + servable (answer) | service_role (the file header wrongly says student RLS) | **P2b:** whole sets, passage embedded, set order kept. A set counts as n towards "Practise 10" (mockup) |
| Mistake Vault list and detail | `mistake.service.ts attachQuestionTexts` :827; `app/(site)/mistakes/[id]/page.tsx` | **none** (a vault row can only come from a guarded answer) | service_role | **P2a** (see the note below): one question with its passage, folded ("Show the passage", mockup) |
| Drill | `fn_generate_mistake_drill` (147, SECDEF; stores a text snapshot) | servable function | student RPC | **P2b:** the passage in the snapshot (md5 / SECDEF re-pin). In P2a the drill keeps skipping set questions (servable unchanged) |
| Memory Lock | `fn_memory_lock_add` / `fn_memory_lock_answer` (servable, client RPC with any question id, `app/(site)/memory-lock/actions.ts:66`); session via `loadPracticeQuestions` | servable + app filter | student RPC / service_role | **P2b:** one question plus its passage. Behind `MEMORY_LOCK_ENABLED` (`lib/memory-lock/flag.ts:8`) |
| Battles | `fn_find_or_create_battle_room` | servable function | student RPC | **P2b:** an explicit `passage_version_id IS NULL` condition in the same migration that lifts servable (battles are off; sets stay out) |
| Adaptive selection and remediation | `adaptive-selection.service.ts:118`, `adaptive-remediation.service.ts:484, 518` | app filter | service_role | Stays closed (adaptive is off). The filter stays |
| Analytics and progress | attempts; `servableTopicCounts` | app filter (counts) | service_role | Counts follow practice in P2b. Scoring is per question (§4) |
| Public stats | `public-stats.server.ts:69` (count), `:103` (sample questions) | app filter | service_role | **Open question 7:** whether set questions count once practice serves them. Sample questions stay set-free (no passage on the landing page) |
| Sitemaps and SEO | `lib/learn/sitemap.ts` lists lessons only | — | — | Nothing |

**Note on the Mistake Vault in P2a.** Once a mock serves a set, a wrong answer to a set question creates a vault row. The
vault list and detail then render the stem with no guard and **no passage**. So P2a must either show the passage there (one
folded `PassageBlock`, recommended) or keep set questions out of the vault until P2b. The drill is safe in P2a, because it
still goes through the unchanged servable function.

### 1.2 Unguarded or loosely guarded paths (found in this read)

1. **Lesson question embeds** (Content Studio): `services/learning/reference-catalog.ts:27-41`.
   - **Fixed in lane LESSON-EMBED-SERVABLE** (owner 27 Dec 2026, no migration): the check refuses a set question
     (status PASSAGE_SET) and a time-sensitive one (TIME_SENSITIVE) in plain words. Gate `scripts/test_lesson_embed_servable.cjs`
     (7 tests, 2 negative controls) is in the CI offline list.
   - The check is `is_current && lifecycle_status === 'PUBLISHED' && questions.status === 'published'`. It does not call
     the servable function, and it checks neither time_sensitive nor the passage.
   - The resolved reference carries the question text, options, correct answer and explanation.
     `components/learning/question-reference.tsx` renders it in lessons, to students and the public.
   - **Fix (small, own lane, before P2 or as P2a's first commit):** refuse a version with a `passage_version_id`, or one
     whose question is time_sensitive, using the same status message style. Add an offline gate with negative controls.
     PASSAGE-GROUPS-P1 PG-07 cannot see this path: it only scans reads that already filter time_sensitive.
2. **Count drift only (no content):** `fn_public_hindi_question_count` (167, anon) and the public topic page's PYQ total
   (`exam-topic.service.ts:97`) count set questions and time-sensitive ones. Decide with open question 7.
3. **AI context (staff only):** `services/ai/curriculum-context-builder.service.ts:302` reads question_versions with no
   lifecycle or passage filter. It feeds authors' AI drafts, not students. Record it, no change.
4. **Bookmarks:** `BookmarkService.toggleQuestionBookmark` accepts any question id but stores ids only and renders no text.
   No change.

## 2. The mock console today, and the smallest passage change

### 2.1 How one question renders

- **Route:** `app/(exam)/mock-tests/[id]/take/page.tsx`, which calls `AssessmentService.startOrResumeAttempt` and renders
  `<MockTestPlayerClient session>`.
- **Session:** `assessment.service.ts:1214-1505` builds `ActiveAttemptSession` (type :284) with one `questions[]`
  (`ActiveTestQuestion`, :263). Rule P3-05: the player gets **no internal ids** (`questionVersionId: ""`, `questionId: null`).
- **Player:** `player-client.tsx` (1,635 lines). It holds `currentIndex` (:87), `currentQ` (:260) and
  `navigateToQuestionIndex` / `navigateToQuestionOrder` (:535, :545). The palette, Previous, Save & Next, the keys and the
  section tabs all use these.
- **Layout:** the row `flex min-h-0 flex-1` (:1354) holds `<main data-question-scroll>` (:1355), the watermark,
  `max-w-3xl` (:1364), `QuestionRenderer` (:1375) and `QuestionOptions` (:1387), with the 320 px palette `<aside>` (:1412).
- **Stems** are plain React text through `UnderlineText` with `whitespace-pre-wrap` (`question-renderer.tsx:66`). There is
  no markdown and no HTML. The passage uses the same component, as the P1 admin `passage-set-panel.tsx` already does.

### 2.2 What stays untouched (P2 does not edit these files)

- Timer: `assessment-timer.tsx`, `lib/assessment/timer.ts`.
- Autosave and position: `answer-sync.ts`, `offline-queue.ts`, `/api/assessment/save-answer`, `/api/assessment/position`.
- Fullscreen: player :395-445.
- Proctoring: `lib/assessment/proctor.ts`, `/api/assessment/proctor-event`.
- Submit: player :889-951, `submit-dialog.tsx`, `submit-flush.ts`, `/api/assessment/submit-attempt`.
- Scoring: `assessment.service.ts:1680-1890`, `lib/assessment/finalize.ts`.

P2 adds **props and markup only** to the player's content row.

### 2.3 Smallest change

1. **Server (:1423):** add `passage_version_id, passage_position, passage_versions(kind, title, passage_text, question_count)`
   to the service-role select. It reads the version the mock pinned through its question version, never "current".
2. **Session shape:**
   - one `passages` map, sent **once per set**: `{ [group]: { kind, title, text } }`;
   - each question gets `passage?: { group, position, count }`;
   - `group` is an opaque ordinal (`"p1"`, `"p2"` …), never `passage_version_id`, so P3-05 holds;
   - sending the text once avoids up to about 60 KB per set of repeated text.
3. **New component `components/assessment/passage-block.tsx`** (`UnderlineText`), used in the console, the result card and
   the vault.
4. **Desktop:** when `currentQ.passage` is set, a `<section data-passage-column>` with its own scroll comes **before**
   `<main>` in the :1354 row, with `key={group}`.
   - The same key keeps the same element, so the scroll position holds while moving inside the set.
   - The heading follows the mockup: "Read the passage · questions 18–22 use it". The question line says "Passage 1 of 5".
   - A **second watermark** goes inside the column: today's watermark is `absolute inset-0` inside `<main>` and would not
     cover the new column.
   - Palette: a set's numbers get the mockup's **blue underline** (it is in the approved design; palette navigation is
     unchanged).
5. **Phone:** a fold inside `<main>`, above `QuestionRenderer` ("Passage for questions 18–22 · Show ▾").
   - It opens on the set's first question and stays open while the group is the same. It folds again on the first question
     after the set (mockup).
   - Recommended without an inner scroll, so the phone keeps one scroll area (open question 2: the mockup shows an inner
     scroll of about 240 px).
6. **Non-set mocks** render byte-identical markup (no passage, no column). A gate pins this.

**EXAM_UX_V1 §1.2** (`docs/design/EXAM_UX_V1_SPEC.md:11`: one scroll area, no nested double scrollbars): the desktop column
is a second scroll area **beside** the question, not inside it. That is the approved exception (decision 8). EXAM-UX-1
pins exactly 2 vertical scroll areas, so it needs a named change (§5.1).

### 2.4 Result and solution

- **Route:** `app/(site)/mock-tests/[id]/result/page.tsx`, which calls `getTestResult` (`assessment.service.ts:1974`,
  select :1982, items :2035-2080) and renders `result-view-client.tsx`. The card is `QuestionReviewCard` (stem :136,
  explanation :192), used at :521 (list) and :621 (phone review mode).
- **P2a:** the same `passages` map.
  - Desktop: passage left, the question and its answer right (mockup).
  - The list: the passage once above its set. With a filter or "Next wrong", it is folded on each card.
  - The set line: "Set RC-12 · 3 of 5 right" and "Other questions from this passage: 19 ✓ · 20 ✓ …" (mockup).
- The **highlighted word** in the mockup's solution passage has no data behind it (P1 stores none). Recommendation: leave
  it out of P2 and treat it as P3, like cloze highlighting in P1 Step 0 §6 (open question 6).

## 3. Builder changes and the per-pattern setting (192)

### 3.1 Today

- `fn_mock_build(uuid, jsonb)`: SECURITY DEFINER, class B-service, service_role only (live body 163:165-306).
  - It is called by `fn_mock_publish` (160:187), which `MockReadinessService.publish` calls (`mock-readiness.service.ts:121`).
  - It works per section by root subject, **oldest first** (`ORDER BY q.created_at, q.id`, 163:276), with no randomness.
  - It is all-or-nothing (`MOCK_SHORT`) and builds once (`ALREADY_BUILT`).
  - It applies medium (`fn_mock_medium_fits`), no-reuse in the full-length series (`fn_mock_question_used_elsewhere`) and
    choice groups (161).
- **The paper is frozen per mock** (`mock_questions.question_version_id`). Every student gets the same paper; the per-student
  generator was dropped in 148.
- A mock reaches its pattern through its template (`mock_tests.template_id` → `mock_templates.pattern_id`). The builder
  already reads `t.pattern_id` (163:193).

### 3.2 Setting

`exam_patterns.max_passage_sets_per_section smallint NOT NULL DEFAULT 2 CHECK (between 0 and 10)`. 0 means no sets in
this pattern.
- `exam_patterns` (002:10) has no JSON config, so a plain column is the cleanest.
- `fn_exam_pattern_intake_create` (157:164) stays unchanged: the default covers new patterns.
- The admin edit of the value: P2a shows it read-only on the pattern (mockup card). Editing comes later, or with the
  pattern editor (open question 5).

### 3.3 Set-aware build (192 shape)

- **New helpers, SECURITY INVOKER,** with `search_path ''`, service_role only:
  - `fn_mock_set_eligible(...)`: every question of the current published passage version is published, in the section's
    root subject, fits the medium and is unused elsewhere. The passage version itself is PUBLISHED and current. The set is
    not time-sensitive.
  - `fn_mock_sets_whole(mock)`: every set in the mock is complete, in one section, with consecutive `question_order` in
    `passage_position` order.
- **Replaced bodies, same signature, class and grants (no new SECURITY DEFINER):**
  - `fn_mock_build`: candidates become units (a single of size 1, or a set of size n), ordered oldest first. A set is taken
    only if it fits the section's remaining count and the section is below the pattern's maximum.
    - The **check pass runs the same greedy fill**, so `MOCK_SHORT` stays exact. Example: required 5 with only one set of 6
      in stock is short, although 6 ≥ 5.
  - `fn_mock_build_state`: `complete` also requires `fn_mock_sets_whole`, so the publish guard refuses a broken set without
    its own body changing.
  - `fn_qf_guard_mock_question_version` (the trigger): a set question is accepted only when its passage version is
    PUBLISHED and current. A lone member added by the admin picker is caught at publish by `fn_mock_sets_whole`.
  - `fn_mock_eligible_counts`: same result columns (no DROP / CREATE), counting whole sets.
- **Live tests:** no sets (open question 4). A live test runs on an ordinary built mock (`event.mock_test_id`), so the
  builder cannot tell. Copy the existing guard instead: the live-test runner already refuses choice-group sections
  (`refuseChoiceGroups("live test")`, `live-test-runner.service.ts:56`). A `refusePassageSets` next to it refuses a mock
  with a set.
- **"Oldest" for a set:** `passages.created_at`, the same idea as `q.created_at` for singles (open question 3).
- **Sets across subjects:** 190 does not stop a set's questions from having different root subjects. Rule: a set is
  eligible for a section only if **all** its questions are in that section's root subject (open question 3).
- **`fn_qf_version_is_servable` is unchanged in P2a** (see §0). In P2b it changes from "no passage" to "passage version
  PUBLISHED and current". In the same migration, battles get an explicit passage exclusion.
- **Standing rule** (P1 Step 0 §5): any future shuffle or blueprint draw (MOCK-RULES P2+) moves a set as one block.

## 4. Attempts and answers: does the passage need storing with the attempt?

**No.**
- `attempt_answers` has `mock_question_id` + `question_version_id`. The version is copied from `mock_questions` by the
  trigger `fn_sanitize_attempt_answer` (003:35-61), so an attempt already pins the version the student saw.
- 190 keeps the passage exact behind that version:
  - `question_versions.passage_version_id` cannot change (`fn_qf_passage_link_guard`, 190:143-146);
  - passage text is frozen outside DRAFT / CHANGES_REQUESTED. PUBLISHED can only move to SUPERSEDED, and a reviewed version
    cannot be deleted (`fn_passage_versions_integrity`, 190:167-219);
  - the foreign keys are `ON DELETE RESTRICT`.
- A set edit creates a new passage version **and** new versions of every question. Old attempts keep the old text, and the
  existing correction note (MISTAKE-VERSION-1) fires per question.
- **Scoring:** none changes. Marks, negative marks, section totals and counts stay per mock question
  (`assessment.service.ts:1727-1787`). Topic analytics use each question's own topic. One caveat: reading time falls on the
  set's first question (time per question).

## 5. Gates, security re-pins, negative controls, size

### 5.1 Gates P2 touches

**Changes that need the owner's OK by name, at the build:**
- **SQL body pins:** MOCK-MEDIUM (offline and live; MM-0 pins the build and guard md5), MOCK-SAFETY (offline, live and
  local), SECTION-CHOICE-GROUP (offline and live), PAY1-PUBLIC-READS-LIVE, `test_mock_section_pattern`,
  `test_exam_question_link`, `test_qf1_question_factory`, `test_row_limit_fix`, `test_admin_ux12`,
  `test-importer-polish-b-local`.
- **Player security:**
  - PAY1-B2B P3-05 (`test_pay1_b2b.cjs:83, 100`): no internal ids to the player. **Add a control:** a passage id sent to
    the player fails.
  - PROCTOR-LOG1 (reads the player).
  - RESULT-SEC1.
  - QBKEY1 (`question-review-card` answer key).
  - The watermark checks in EXAM-UX-1 and F3-PLAYER: the passage column gets its own watermark.
- **Layout:** EXAM-UX-1 (`test_exam_ux1.cjs:112-124`, exactly 2 vertical scroll areas → 3 on desktop when a passage is
  shown; the approved exception), `test_ux1b_shell.cjs:242-246`, and `scripts/live/test_exam_ux1_pages.cjs:116-122` (the
  fixture `?long=1` gains a set).
- **P2b only (servable lift):** QBKEY1 K-6 and PASSAGE-GROUPS-P1 PG-06 / P-1 assert today that set questions are not
  servable. These negative controls flip to "servable only when the passage version is published and current". Also
  affected: FLAGS-LIVE, PAY1-B2B-LIVE, PAY1-B3-LIVE, F2-PRACTICE, MEMORY-LOCK-F5, IMPORTER-POLISH-B and
  REVIEW-STUDENT-FIXPACK.

**Non-security pins (named in the report, no stop):**
- UNDERLINE-RENDER, F4-RESULT, RESULT-UX1, MISTAKE-VERSION1, MOCK-RULES1-P1, PLAYER-RESUME, BRAND-ICONS1;
- PATTERN-INTAKE-P1 and EXAM-INTAKE-E2 (new column; E2 L-0a lists 192);
- TYPES-1 (types regenerated after the apply);
- SECDEF-RATCHET (notes only; the counts do not change).

### 5.2 New gates and negative controls

- **PASSAGE-GROUPS-P2** (offline) and **PASSAGE-GROUPS-P2-LIVE** (dbtail, transactions rolled back). Their controls:
  1. A lone set member put into a mock: the publish guard refuses it.
  2. A set split across two sections: refused.
  3. More sets than the pattern's maximum: the extra set is skipped, singles fill the section, and a pattern with 0 takes
     no set.
  4. A set that does not fit: skipped, never cut. The questions stay in `passage_position` order.
  5. `MOCK_SHORT` is exact with set-only stock (required 5, one set of 6 → short).
  6. A superseded passage version is never shown: an old attempt shows the version it pinned.
  7. A student session cannot read passages (RLS, no grant), and the player payload carries no passage id (P3-05).
  8. Battles, adaptive, Daily 10Q and live tests never receive a set question.
  9. P2a only: `fn_memory_lock_add`, the drill and the practice answer check still refuse a set question (servable
     unchanged).
  10. The lesson embed refuses a set question and a time-sensitive one (§1.2).
  11. A mock without a set renders byte-identical console markup.
- The gates naming a changed function run locally first (`grep -l fn_name scripts/live/*.cjs scripts/*.cjs`, `--pre`),
  plus the GATE-SEARCH-WIDE set, one at a time, as for 190.

### 5.3 Size

Measured on the last server-checks build (the P1 code, Node 20):

| Route | Measured | Cap | Left |
|---|---|---|---|
| `/(exam)/mock-tests/[id]/take/page` | 153,036 B | 153,088 B | **52 B** |
| `/(site)/mock-tests/[id]/result/page` | 144,830 B | 144,896 B | **66 B** |
| `/(site)/mistakes/[id]/page`, `/(site)/mistakes/page` | — | 125,952 / 123,392 B | measure at build |
| `/(site)/practice/session/page`, `/(site)/memory-lock/session/page` (P2b) | — | 134,144 B each | measure at build |

- `PassageBlock` with the column / fold logic is small, but any byte over the cap fails ROUTE-JS-BUDGET. Expect a **named
  cap raise of about 0.5–1 KiB** each for the console and the result routes.
- `next/dynamic` loading of the block only when a passage exists adds loader code itself, so it is not a clear win; measure
  both at the build.
- No new icons.
- WORKER-SIZE: 22,528 KiB cap, last deploy about 17.8 MB. 192 and the P2 code are an estimated +20–40 KiB.

## 6. Phases

- **Fix first (small, own lane, no migration):** the lesson-embed check (§1.2), with an offline gate and negative controls.
  UI / service only, so no dispatch (SPEED-RULES-1).
- **P2a: mocks (migration 192, one full dispatch):**
  - the setting column, the set-aware `fn_mock_build` / `fn_mock_build_state` / `fn_mock_eligible_counts`, the mock guard
    and the two INVOKER helpers;
  - the console passage column / fold and the palette underline;
  - result and solution;
  - the Mistake Vault list and detail (one question + folded passage);
  - servable unchanged; P2 gates, re-pins and size caps.
- **P2b: practice and revision (needs SQL, so a migration number; one full dispatch):**
  - the servable lift with the battle exclusion;
  - topic practice by whole sets (`pickSet`, "a set counts as n");
  - drill snapshot with the passage;
  - Memory Lock (one question + passage);
  - analytics and public counts per open question 7.
- **P3 (later, from P1 Step 0 §6):** highlights in the passage, passage images, Hindi/English pairing, RC accuracy in analysis.

## 7. Recommendation

1. Approve the **lesson-embed fix** as its own small lane now: it closes a real gap whatever P2's timing.
2. Build **P2a** as in §6, with **servable unchanged** and sets entering only mocks through the guard and the builder.
   Pin the console's untouched parts with a gate.
3. Keep live tests, battles, adaptive and Daily 10Q **set-free**.
4. Then **P2b**, which lifts servable once practice, the drill and Memory Lock can show the passage. P2b needs a migration
   number (193 if free).
5. Size: approve up to about **+1 KiB** on the console and result caps for P2a, the exact number measured at the build.

## 8. Open questions for the owner

1. **Phasing:** P2a (mocks, result, vault display) then P2b (practice, drill, Memory Lock, the servable lift), as in §6?
2. **Phone fold:** without an inner scroll, so the page grows and one scroll area is kept (recommended); or with the
   mockup's inner scroll of about 240 px (a nested scroll, against EXAM_UX_V1 §1.2)?
3. **Builder details:**
   - "oldest" for a set = `passages.created_at` (recommended)?
   - a set is eligible only if all its questions are in the section's root subject (recommended)?
4. **Live tests:** no sets in P2 (recommended), or the live-test player gets the passage too?
5. **Setting edit:** read-only on the pattern in P2a with default 2 (recommended), or editable in the admin pattern screen
   now?
6. **Solution highlight:** leave the highlighted word out of P2 (no data; P3), as recommended?
7. **Counts:** once practice serves sets, do set questions count in the public "questions" counter and the Hindi count?
   Recommended yes for the counts. Sample questions on the landing page stay set-free.
8. **Desktop width:** two columns from 1280 px (recommended; the gated console viewports start there), with the phone fold
   below 1280? Or from 1024 px, where each column would be about 350 px?

## 9. Owner answers (27 Dec 2026)

1. **Phasing:** P2a / P2b split agreed. The servable check stays closed in P2a.
2. **Phone:** one scroll area (no inner scroll in the fold), plus a "Go to question ↓" link at the end of the passage.
3. **Builder:** "oldest" = the passage's creation date. A set is eligible for a section only if all its questions are in
   that section's subject.
4. **Live tests:** refuse sets the way they refuse choice groups (in the live-test runner).
5. **Max sets setting:** read-only in P2a, default 2, 0 = no sets.
6. **Solution highlight:** waits for P3.
7. **Public counters:** count set questions only from P2b.
8. **Desktop width:** two columns from 1280 px. Below that, the passage sits above the question.

**Route caps:** the exact console and result raises are proposed at the P2a build, for the owner's named OK.

**Order:** LESSON-EMBED-SERVABLE (push on the owner's "release": deploy + smoke; the nightly is the proof) → P2a build →
192 on the owner's "go DB".
