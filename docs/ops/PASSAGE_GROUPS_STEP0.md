# PASSAGE-GROUPS — Step 0 (read-only), 26 Dec 2026

**Status: OPEN.** This is a report only: nothing was built, nothing was read from or written to the database, and no gate
was run. Migrations: **190** = P1, **191** = Extra e-mail, **192** = P2 (owner, 26 Dec 2026).
**Owner decisions on §8: recorded in §9 (26 Dec 2026). Not building yet:** the architect draws the P1 + P2 mockup for owner
approval first (#127).

**Read against** origin/main 34f969b5 (worktree `C:\cl-passage-groups`, branch `docs/passage-groups-step0`). Paths below
are relative to the repo root; migration files are given by their number (`supabase/migrations/2026…NNN_*.sql`).

**The need.** SSC cloze tests and reading-comprehension (RC) sets use one passage for about 5 questions. Today every CSV
row repeats the whole passage inside `question_text`, so a row can go over the 2,000-character stem limit and be skipped
(the owner's importer screenshot shows rows 18 and 20 skipped).

## 1. Current data model (what exists today)

### 1.1 Questions, versions, options and answers

| Part | Where | Facts that matter here |
|---|---|---|
| `questions` | 001:147 | `status` draft / review / published / archived; `canonical_topic_id`, `subtopic_id`; `exam_id` NOT NULL and immutable (158/159); `time_sensitive` (174) |
| `question_versions` | 001:156, 063:57-78 | `question_text`, `language` en/hi, `difficulty`, `question_image_url`, `options_type`, `is_current`, `lifecycle_status` DRAFT → IN_REVIEW → (CHANGES_REQUESTED) → APPROVED → PUBLISHED → SUPERSEDED / REJECTED, `content_checksum` |
| `question_options` | 001:175 | exactly 4, keys A–D, `option_text` ≤ 500, `option_image_url`, `order_index` |
| `question_answers` | 001:189 | `correct_option_key`, `explanation_md` (40–6,000); server-only, no client policy (063:1024) |
| Workflow | 063:540-682, 174 | `fn_transition_question_version`, `fn_publish_question_version`, `fn_update_question_draft`, `fn_create_question_revision` (one open revision at a time). All are SECURITY DEFINER and service_role only |
| Immutability | 063:768-944 | `trg_qf_question_version_integrity` plus the options, answers, authoring and publication guards: content is frozen outside DRAFT / CHANGES_REQUESTED, versions from IN_REVIEW on cannot be deleted, and a lifecycle change needs the `app.qf_lifecycle_write` GUC |

### 1.2 Hindi / English

- Each version carries one `language`. **Hindi and English versions of a question are not linked anywhere**: no
  translation group exists, and a Hindi question is simply another question.
- In the CSV, `hi` or `hindi` means Hindi and anything else is English
  (`services/question-factory/question-csv-importer.service.ts:176`). The script and English-only-section checks only warn
  (`lib/admin/row-language.ts:47-55`).
- 163 (mock_medium): `mock_tests.medium` must match the version's language (`fn_mock_medium_fits`). A LANGUAGE-subject
  section (English Comprehension) takes any language.

### 1.3 Images

- **There is no images table.** The existing columns are `question_versions.question_image_url` and
  `question_options.option_image_url`.
- Only our own stored WebP files are accepted (173:80-92). In the importer, `[IMAGE R-Q4]` markers fill image slots
  (`lib/admin/image-markers.ts`).

### 1.4 Length limits

| Limit | TypeScript | SQL |
|---|---|---|
| Stem ≤ 2,000 | `types/question-factory.ts:18`, `question-validation.service.ts:481` | `fn_qf_assert_item_shape` (173:59) |
| Option ≤ 500 | `types/question-factory.ts` | none |
| Explanation 40–6,000 | `types/question-factory.ts` | ≥ 40 only (173:77) |
| 1–25 items per import call | `QF_MAX_ITEMS_PER_BATCH` | 175:82 |

- No column has a CHECK on its length.
- No gate pins the 2,000 limit.
- In step 3 of the importer, this error shows as **"Other problem"**: it has no name of its own (`lib/admin/check-groups.ts:55-91`).

### 1.5 Duplicate check

- The checksum is `fn_question_stem_checksum` (063:136): sha256 of the stem, normalised, plus the figure and option-image
  hashes (173:184).
- Migration 175 counts a question as a duplicate only when the checksum, the option set and the right option all match.
  The same options with another right answer is `QF_CONFLICTING_ANSWER`.
- The lookup is scoped by `canonical_topic_id`, under an advisory lock.
- Similar wording (≥ 0.70) together with the same 3 or 4 options gives a warning only; the row still imports
  (`lib/questions/duplicate-rule.ts:6-15`).
- **Passage effect today:** five rows that repeat the passage only look alike when their options also match, so this
  rarely triggers.
- **Passage effect in the new model:** cloze stems such as "Select the most appropriate option to fill in blank 1" repeat
  across different passages. Two such rows with the same options and the same right answer would be refused as **exact
  duplicates** of each other. See §3 for the fix.

### 1.6 Mock assembly

- Tables (002): `mock_templates`, `mock_tests` (`medium`, `is_dynamic`), `mock_sections` (`marks_per_question`,
  `negative_mark`, `duration_minutes`, `choice_group`), `mock_questions`.
- A mock pins `question_version_id`. Order is one sequence for the whole mock, `UNIQUE(mock_test_id, question_order)`
  (002:136), with a composite FK to the section.
- `fn_mock_build` (body 163:165-306) works per section by root subject.
  - It takes the **oldest eligible question first** (`ORDER BY q.created_at, q.id`); it is not random, and it does not
    pick by topic or difficulty.
  - It is all-or-nothing (`MOCK_SHORT`) and builds once (`ALREADY_BUILT`).
  - No-reuse is keyed by question_id, for full-length series only (163:87-131).
- Servable: `fn_qf_version_is_servable` drops `time_sensitive` questions (174:648). Reserved Pro questions:
  `fn_reserved_question_ids` (144).
- **A second builder writes `mock_questions` directly:** the current-affairs Daily 10Q
  (`services/current-affairs-daily-quiz.service.ts:357, 501`). Daily 10Q is a real mock taken in the mock console.
- MOCK-RULES-1 Phase 1 is TypeScript only: timer anchor, submit flush and ranking. Sectional timing, shuffle and the
  blueprint engine are later phases (`docs/ops/BACKLOG.md:638-655`).

### 1.7 Attempts, scoring and timers

- `test_attempts`, and `attempt_answers` with `mock_question_id` + `question_version_id`, UNIQUE per mock question
  (002:163). `test_results` and `section_results`.
- Scoring is TypeScript, per mock question: `AssessmentService.submitTestAttempt` (`services/assessment.service.ts:1636-1807`).
- There is **one global server timer**. There is no section timer and no section lock: tabs move freely
  (`player-client.tsx:1336`). `mock_sections.duration_minutes` is used for display only.

### 1.8 Practice, Mistake Vault, Memory Lock and the rest

| Surface | Selection | Unit |
|---|---|---|
| Practice (`lib/practice/engine.ts:33-74`) | Fisher–Yates shuffle, unseen first, round-robin diagnostic; reserved-Pro and time-sensitive filtered per question (`lib/practice/server.ts:157-168`) | question |
| Mistake Vault (`user_mistake_vault`, 030) | UNIQUE(user, question); drill via `fn_generate_mistake_drill` (147:664) | question |
| Memory Lock (095, `lib/memory-lock/*`) | most overdue first, scheduled per question; rendered by `PracticeRunner` | question |
| Daily 10Q | per article, `display_order` | question (CA, never a passage) |
| Battles | `ORDER BY random()` (167:351); off by default (`config/features.ts:33`) | question |
| Adaptive player | one step at a time; off by default (`config/features.ts:30`) | question |

### 1.9 Anything passage-like?

**Nothing.** No migration, type, service or component has a passage, comprehension, stem-group, parent-question or
shared-context field. The only "group" is the unrelated `choice_group` (161). BACKLOG has **no PASSAGE-GROUPS entry** and
no cloze or passage item.

The only hints:
- `lib/syllabus/single-subtopic.ts:30-31` (keywords);
- the exam fixture `?long=1`, which puts a passage inline in the stem (`app/(fixture)/dev/exam-fixture/page.fixture.tsx:25-49`);
- `docs/design/EXAM_UX_V1_SPEC.md:11` ("only the question panel scrolls (long passages/options)").

## 2. Proposed model (migration 190)

### 2.1 Tables

**`passages`** is the identity of a set:
- `id`, `exam_id` (NOT NULL, immutable like `questions.exam_id`), `canonical_topic_id` (Reading Comprehension / Cloze Test);
- `kind` (`reading` | `cloze`);
- `status` (draft / review / published / archived, as on `questions`);
- `created_by`, `created_at`.

**`passage_versions`** is the immutable content:
- `id`, `passage_id`, `version_number` (UNIQUE per passage);
- `lifecycle_status` (the same 7 values), `is_current` (implies PUBLISHED, as on questions), `published_at`;
- `language` en/hi;
- `title` (optional, ≤ 200);
- `passage_text` (100–6,000 characters, CHECK in SQL and TypeScript; `[[u]]` underline marks allowed, plain text otherwise);
- `content_checksum` (the same `fn_question_stem_checksum`);
- PYQ source (`pyq_year`, `pyq_source`, `pyq_reference`). A set comes from one paper, so its questions inherit it.

**The link** goes on the question **version**, not the question:
- `question_versions.passage_version_id` (nullable FK);
- `question_versions.passage_position` (smallint, 1..n);
- UNIQUE(`passage_version_id`, `passage_position`);
- a CHECK that both are NULL or both are set.

The link lives on the version because the version is what is pinned in mocks and attempts: a result then always shows the
exact passage the student read.

**Checks** (in `fn_qf_assert_item_shape` / the set functions):
- every question in a set has the passage's language, exam and kind-appropriate topic;
- a set has 2–10 questions (SSC: 5).

### 2.2 Rules

**(Recommended) Review and publish the set together.** One review item is the passage plus its questions:
- The reviewer approves the set. The 6-item checklist is per question, plus one passage line: "the passage matches its
  questions; no answer depends on text outside the passage".
- `fn_publish_passage_set` publishes the passage version and all its question versions in one transaction. It is all or
  none.
- A single question in a set cannot be published, sent back or rejected alone. "Changes requested" on one question
  returns the whole set to DRAFT.
- Separate review is possible, but then a set can be half published, and every surface would need a "set incomplete"
  rule. Not recommended.

**Immutable published versions.**
- The new tables get the same integrity triggers as 063: content frozen outside DRAFT / CHANGES_REQUESTED, no delete from
  IN_REVIEW on, lifecycle writes only through the functions.
- A fix to a published set is a **set revision**. `fn_create_passage_set_revision` makes passage v(n+1) DRAFT plus a new
  DRAFT version of every question in it, copied unchanged and linked to the new passage version. It is one admin action
  and one review, and publishing supersedes the old set as a whole.

**Mock block.**
- A set moves into a mock as one block: all its questions or none, in `passage_position` order, with consecutive
  `question_order`, inside **one** section.
- Enforcement:
  1. `fn_mock_build` picks sets as units (§5).
  2. `fn_mock_publish` refuses a mock that holds a broken set (missing question, wrong order, gap, or two sections). This
     also catches the Daily 10Q writer and any future builder.
  3. `fn_qf_guard_mock_question_version` refuses a passage question whose set is not fully published.

**Language.** Hindi and English passages are separate sets, as questions are today; pairing is P3 at most.

### 2.3 Also in 190 (each is a must, from the patterns in §1)

- RLS on, no client policies (as on `question_versions` after 146). All reads stay server-side.
- New SECURITY DEFINER functions go into `scripts/secdef/allowlist.json` and `service-role-rpcs.json`, with the
  SECDEF-RATCHET and SECDEF-total pins updated in the same change.
- The full content purge (169:282-305) has to include the new tables and their triggers.
- `docs/database/rollback/190_rollback.sql`, with its chain stated (ROLLBACK-CHAIN-1).
- Types regenerated (TYPES-1).

## 3. Importer

### 3.1 New columns

| Column | Rule |
|---|---|
| `passage_key` | optional; 1–32 chars `[A-Za-z0-9_-]`; names the set **within this file** only (e.g. `RC1`, `CLOZE-2`) |
| `passage_text` | on the **first** row of a key only. Later rows leave it blank; a later row with the identical text is accepted, and a later row with different text is an error |
| `passage_title` | optional, first row only |
| `passage_kind` | optional (`reading` / `cloze`); default from the topic (Cloze Test → cloze, otherwise reading) |
| `question_text` | for a set row, only the question ("What is the tone of the passage?", "Blank 1"); still ≤ 2,000 |

- The order inside a set is the order of its rows in the file. No `passage_order` column is needed.
- Rows without `passage_key` import exactly as today.

### 3.2 Validation (the client structural check and Gate 1 on the server, same messages)

1. All rows of a key are **consecutive** in the file, so the CSV reads as a set and the error can name rows "16–20".
2. One exam, section, topic, language and PYQ source across a set.
3. Set size 2–10.
4. `passage_text` 100–6,000 characters after trimming. It has no image markers in P1.
5. **All or none:** a bad row skips **its whole set**, never just that row. The report says, for example, "Set RC1 (rows
   16–20) skipped: row 18 — the right answer is not one of A–D". Other sets and single rows still import, so the owner's
   rule "one bad row never blocks import" holds outside the set.
6. **Slicing never cuts a set.** The 20-row dry-run slices and the 25-item RPC chunks end at set boundaries (a set of 10
   still fits in one chunk), so a set is written in one atomic `fn_import_question_drafts` call.
7. The stem-over-2,000 error gets its own step-3 name ("Question text too long (over 2,000 characters)") in place of
   "Other problem". This is a small fix that helps today's rows too.

### 3.3 Duplicate check per passage

- **Passage:** the checksum of `passage_text` per exam and topic. A match with an existing set that is not REJECTED
  refuses the set as already imported, and shows that set's id.
- **Question:** inside a set, the question's checksum also covers the passage checksum (stem + `psg:` + passage
  checksum). "Blank 1" in two different cloze passages is then never a duplicate. Inside one passage, the same question
  twice is still refused.
- The near-duplicate warning compares only questions of the same passage. Without the repeated passage text, the false
  similarity disappears.

### 3.4 Step 1 prompt builder and CLI

- The AI prompt gets a "passage set" variant that asks for `passage_key` and `passage_text`.
- `scripts/content/content-import-1.cjs` uses the same service, so it gets the columns for free. It is not run (no content
  ops without the owner).

## 4. Student and admin views (P2, except admin review in P1)

| Surface | Today (file) | Needed |
|---|---|---|
| Mock console | `app/(site)/mock-tests/[id]/take/page.tsx`, `player-client.tsx:1354-1412` (one scroll area, `max-w-3xl`, 320 px palette) | **Desktop (≥ 1024 px):** passage column on the left with its own scroll, question and options on the right; the palette stays. **Phone:** a "Passage" card above the question, collapsible, open on the first question of a set and remembered while moving inside the set. For cloze, the blank number is shown in the question. Palette numbers of a set are bracketed. **This needs an owner exception to EXAM_UX_V1 §1.2** ("one scroll area, no nested double scrollbars"): two side-by-side scroll areas, not nested |
| Result / solutions | `components/assessment/result-view-client.tsx:482-635`, `question-review-card.tsx:136` | The passage shown once above its questions in the list. With a filter (wrong / skipped) or "Next wrong", the passage is shown collapsed on each card. The collapsed row preview shows the question, never the passage opening |
| Practice | `components/practice/practice-runner.tsx:154-173` | The passage above the question (collapsible on phone). In topic practice the set is served whole and in order (§5) |
| Mistake Vault (list, detail, drill) | `components/mistakes/mistake-card.tsx`, `app/(site)/mistakes/[id]/page.tsx:96`, `mistake-drill-runner.tsx:246` | The single wrong question with its passage (collapsed on phone). The vault stays per question |
| Memory Lock | `PracticeRunner` via `app/(site)/memory-lock/session/page.tsx` | As practice. Scheduling stays per question; the question is shown with its passage |
| Admin review | `components/admin/questions/review-queue.tsx:698-784` (StudioDrawer), `QuestionRenderer mode="review"` | **P1.** One queue row per set ("RC1 · 5 questions"); the drawer shows the passage plus all questions, the per-question checklist and the passage line. Approve, send back and publish act on the set |
| Question bank and edit | `components/admin/admin-question-manager.tsx:577-792` | **P1.** A set badge on its questions; editing one opens the set revision |
| Live test, battles, adaptive | `live-test-player-client.tsx:457`, `fn_find_or_create_battle_room` | Passage questions are **excluded** (battles and adaptive are off; live tests stay single questions) |

- There is no shared student stem component: practice, the vault and the result card each render `UnderlineText`
  inline.
- P2 adds one `PassageBlock` (with `UnderlineText` inside) and wires it into the 6–8 places above.

## 5. Effects

| Area | Effect |
|---|---|
| Scoring | **None.** A passage is a display and grouping unit, not a scoring unit; marks and negative marks stay per mock question |
| Timers | None. One global timer; time per question still builds up per question, so reading time falls on the first question of a set (worth knowing for analytics) |
| Sectional rules | A set never crosses sections: it is picked inside one section, and `fn_mock_publish` checks it. Choice-group sections are taken whole, so no effect |
| Selection: mock builder | `fn_mock_build` treats a set as one candidate of size n, taken only if it fits the section's remaining count. It works oldest first, as today: sets and singles in `created_at` order, with a set skipped when it does not fit and the remainder filled with singles. `MOCK_SHORT` stays exact. `fn_mock_eligible_counts` counts questions in whole sets |
| Selection: per-set rules | No-reuse (any question of a set used elsewhere → the whole set is out), medium (the passage's language), reserved Pro (any question reserved → the set is out of practice), and time-sensitive (any → the set is not servable). These are checked per set, never per question |
| Selection: practice | `pickSet` picks whole sets as units, counting n towards the set size and keeping their order. The diagnostic takes no passage sets (it should stay short) |
| MOCK-RULES later phases | Add a standing rule: **any future shuffle or blueprint draw moves a set as one block.** Recorded so MOCK-RULES P2+ inherits it |
| Time-sensitive tag | Stays on questions. A set is excluded if any of its questions has it (RC and cloze practically never do) |
| Gates (new) | **Offline:** PASSAGE-GROUPS-P1 (CSV rules 1–7, the all-or-none report, slicing at boundaries, checksum scope) and PASSAGE-GROUPS-P2 (builder fit rule as a pure mirror, the `PassageBlock` places, the phone collapse). **Live:** PASSAGE-GROUPS-LIVE in the CI live job, shard db (190 triggers: frozen content, set publish all or none, publish guard on a broken set, the no-reuse / medium per-set rules, rollback chain) |
| Gates (re-run, changed functions) | `scripts/db/test-importer-fixpack-local.cjs`, `test-importer-polish-b-local.cjs`, `test-question-images-local.cjs`, `test-exam-question-link-local.cjs`; `scripts/live/test_mock_medium_live.cjs`, `test_mock_safety_live.cjs`; offline `test_importer_fixpack.cjs`, `test_bulk_importer2.cjs`, `test_qf1_question_factory.cjs`, `test_mock_medium.cjs`, `test_mock_safety.cjs`; SECDEF-RATCHET. These are found with the CLAUDE.md grep at build time. Live gates run one at a time, never in parallel |
| Release class | Database and migration → a full `live: true` dispatch for each phase that changes SQL (SPEED-RULES-1) |
| Size (estimate) | 190: 2 tables, 2 columns, about 4 new functions (set publish, set revision, set transition, set check), and new bodies for `fn_import_question_drafts`, `fn_qf_assert_item_shape` and the servable / guard functions. P1 app code: importer, review drawer, services, roughly +30–60 KiB of Worker. P2: builder SQL, `PassageBlock` and 6–8 surfaces, roughly +20–40 KiB. WORKER-SIZE is 17,863 KiB at the last deploy, against the 22,528 KiB cap. This is an estimate, not measured |

## 6. Phases

**P1 — model, importer and admin review (migration 190).**
- Tables, link, triggers, set functions, SECDEF lists, purge, rollback and types.
- Importer columns and rules 1–7, the per-passage duplicate check, the step-1 prompt variant, and the step-3 name for
  "stem too long".
- Admin review queue and drawer per set, plus the bank badge.
- **Passage questions are published but served nowhere.** `fn_qf_version_is_servable` returns false for a version with a
  `passage_version_id`, and the practice, battle and memory-lock loaders filter the same way. The mock publish guard
  already refuses broken sets.
- So P1 is safe on its own, like DEPLOY-BEFORE-ACTIVATE: content can be loaded and reviewed before any student sees it.

**P2 — mock and practice display (needs its own migration number for the builder; not reserved yet).**
- `fn_mock_build` and `fn_mock_eligible_counts` work by set; servable lifts the P1 exclusion.
- `PassageBlock` in the console (desktop split, phone collapsible), result, practice, the vault and Memory Lock.
- `pickSet` works by whole set.
- Ships only after P1 is live and the owner has checked a reviewed set in admin.

**P3 (optional, later):**
- cloze blank highlighting inside the passage;
- passage images;
- Hindi/English pairing;
- RC accuracy as its own line in analysis.

## 7. Recommendation

Build P1 as above, with the set as one unit everywhere it matters: import (all or none), review and publish (together),
mocks (one block, one section, in order) and revision (a whole-set revision). Keep scoring, timers and the vault per
question.

The link sits on `question_versions` so that published versions, mock pins and attempts stay exact without any new pinning
column.

P1 serves nothing to students. P2 turns sets on together with their display, so there is never a moment when a student
sees a question without its passage.

## 8. Open questions for the owner

1. **Review and publish:** together as one set (recommended) or each question separately?
2. **Import all or none per set:** a bad row skips its whole set (recommended), not just that row. This is a narrowing of
   "one bad row never blocks import", and applies only inside the set.
3. **Limits:** passage 100–6,000 characters, set 2–10 questions, `passage_key` ≤ 32 characters. Are these right for SSC
   RC and cloze, including Hindi passages?
4. **Consecutive rows:** must the rows of a set sit together in the CSV (recommended)?
5. **Passage images:** not in P1 (recommended)?
6. **Existing questions** that already carry the passage inside `question_text`: leave them untouched (recommended; no
   content op without you), or re-import them later as sets yourself? Their number was not read, because nothing touched
   the DB.
7. **Practice:** whole sets in topic practice, and a single question with its passage in the vault, Memory Lock and the
   drill (recommended)?
8. **Mock console on desktop:** a passage column beside the question. This is an exception to EXAM_UX_V1 §1.2 (two
   side-by-side scroll areas). Approve, or keep one scroll area with the passage above the question on every size?
9. **Builder fill rule (P2):** oldest first, with a set taken only if it fits (recommended)? Should a section be capped
   at some number of sets (e.g. SSC CGL English: 1 RC + 1 cloze), or does that wait for the blueprint engine?
10. **PYQ source on the passage**, with its questions inheriting it (recommended)?
11. **Migration numbers:** 190 = PASSAGE-GROUPS P1 and 191 = Extra e-mail (your note). P2 needs one more number. Also,
    MIGRATION-NUMBERS on main lists only 186–188; 189 (SIGNED-IN-DEVICES) is recorded only on its local branch.

## 9. Owner decisions (26 Dec 2026)

The owner answered every question in §8. Each decision replaces the matching recommendation in §2–§6.

| # | Decision |
|---|---|
| 1 | Review and publish **as one set** (§2.2 as recommended) |
| 2 | One bad row → **its whole set is skipped**; other sets and single rows still import |
| 3 | Limits approved: passage **100–6,000** characters, **2–10** questions per set, `passage_key` **≤ 32** characters |
| 4 | The rows of a set must be **contiguous**; otherwise a clear error naming the key and its rows |
| 5 | **No passage images in P1** |
| 6 | Existing questions with the passage inside `question_text` stay **untouched**. P1 adds a **read-only count** of them (a report, no write) |
| 7 | Topic practice = **whole sets**. Mistake Vault, Memory Lock and the drill = **the single question plus its passage** |
| 8 | **Approved:** the desktop two-column passage layout, as an exception to EXAM_UX_V1 §1.2. Phone: the passage **folded above the question** |
| 9 | Builder: **oldest first**, a set taken **only if it fits whole**. The maximum number of sets per section is a **per-pattern setting, default 2**. It lives on the exam pattern; the exact column is chosen at the P2 build (the candidates are `exam_patterns` and `pattern_sections`, 002:32), and it ships in 192 |
| 10 | The PYQ source sits **on the passage**; its questions inherit it |
| 11 | Migration numbers: **190 = P1**, **191 = Extra e-mail**, **192 = P2** |

**Next:** the architect draws the P1 + P2 mockup for the owner's approval (#127), covering:
- the importer's set rows and set-skip report;
- the admin review drawer for a set;
- the console on desktop (two columns) and phone (folded passage);
- the result, practice and Mistake Vault cards.

No code until that mockup is approved and the owner says "go". Status stays **OPEN**.
