# LEARN-CANONICAL: Step 1 plan (L1 + L2 Learn tab built, L2 links and L3 planned)

Decision #118 (owner, 11 Dec 2026). The full text lives in the owner's project; this file is the repo plan that carries it
out. Status on 21 Dec 2026: **L1 built locally** (branch `feat/learn-canonical-l1`, waits for "release"). **L2 Learn tab
built locally** on top of L1 (mockup approved 21 Dec 2026; fixture screenshots approved 21 Dec 2026; parked until
the rebase onto DESIGN-V2-1 P2, then pushed on the owner's "release"). **L2 links** (section 4, L2-3) are next. **L3 needs explicit owner approval** (#100), step by step.

## 1. The decision in one screen

- One canonical lesson home: the **master lessons**, `learning_documents` with `document_type = 'NODE_LESSON'` (one per
  master-tree node) and their `document_versions` in `BLOCKS` format, served at `/learn/<path>` and `/hi/learn/<path>`.
  Unit documents (`learning_unit_id`, the six older document types) are legacy.
- Every link points there: test-result "Learn more", mistakes, recommendations, Exam Bridge, current-affairs mappings,
  sitemap, admin.
- A dashboard tab **Learn (सीखें)**: Exam → Subject → Topic → Lesson; an exam switch for students with more than one
  exam; a "lesson read" tick; each lesson ends with "Practise 10 on this topic"; Hindi or English by the student's medium.
- **All lessons are free.** Pro never locks a lesson; Pro only adds guided paths.
- One lesson per topic per language. Published versions are immutable.
- Old URLs keep working through permanent redirects.
- Old stores are retired only after explicit owner approval (#100). No content import, bulk edit or delete without it.

## 2. What exists today (Step 0, read-only, 21 Dec 2026)

Counts only; no content was read.

| Store | Role | Rows |
|---|---|---|
| `learning_documents` NODE_LESSON + `document_versions` BLOCKS | **canonical** | 18 published (17 real, 1 test): 1 topic, 17 subtopics. 0 Hindi published |
| `learning_documents` with a learning unit + `learning_units` | legacy | 2 documents (both ARCHIVED, test), 1 unit (inactive) |
| `document_versions` LEGACY_MDX | retired format (CA-3), never served | 2, none current |
| `retired.articles` / `article_versions` / `learning_resources` / `learning_resource_topics` | moved out in migration 073 | 1 / 0 / 1 / 0 |
| `courses` + `course_lessons` (+ `user_course_progress`, `user_lesson_completions`) | old course runtime, behind `FEATURE_COURSES` | 1 course, 1 lesson (no document), 0 completions |
| `learning_content_artifacts` / `learning_assets` / bindings | Phase 3b groundwork | 0 / 0 / 0 |
| `exam_node_notes` | per-exam notes on top of a master lesson (keep) | 0 |
| `exam_knowledge_documents` | exam info pages, **not lessons** (keep) | 301 (289 published) |
| `search_indexes` | no reader since PAY-1 B3 | 1 (the old course) |

Rows that point at a lesson: current-affairs mappings, discussion threads, batch assignments, daily recommendations: 0
each. Student lesson activity is all on master lessons: 4 progress rows, 4 reading sessions, 12 quick-check answers.

The live tree has 82 topics and 273 subtopics; 18 have a lesson. One exam course is LIVE (17 of the 18 lessons).

**Pro today:** no lesson is locked. `access_settings.paywall_enabled = false`, the only `LESSON` policy is `*` = FREE, all
18 lessons resolve FREE, and no per-lesson row exists. Nothing *enforces* #118 yet: the admin access panel still offers
the `LESSON` (and `TOPIC`) kind, so an admin could set a lesson to PRO and, once the paywall is on, it would lock (see L3-1).
(`getLessonAccessSettings` no longer exists: PAY-1 B3 moved every lesson check to `accessMany("LESSON")`.)

## 3. L1: built (code only, no DB, no content change)

1. **The resolver reads master lessons first and never loses them.** `resolveForTopics`, `listPublished`,
   `resolveDocuments` and `getArticle` used to read unit documents first and return empty (or `null`) when that read
   failed, before adding the master lessons. If `learning_units` were ever retired or renamed, mistakes "Learn more",
   `/articles`, the test result and `/articles/<slug>` redirects would all have lost every lesson. Now the master-lesson
   read goes first (in parallel), and the unit read goes through `legacyUnitRows`, which turns an error, a throw or a
   non-list answer into "no unit documents".
2. **Test-result "Learn more" links straight to `/learn`.** `resolveLearningResourcesForTopics` carries the resolver's own
   link (`learningHref`); the assessment result passes it on; `learnHref(slug, href)` in `lib/assessment/result-ux.ts` uses
   it when it is a `/learn` or `/hi/learn` path, else falls back to `/articles/<slug>` (legacy documents). This applies to
   the review card, the weak-topic list and the "Open lesson" next step. No more 308 hop.
3. **Sitemap section C lists only servable documents.** The servable rule moved to `lib/learning/servable-document.ts`
   (the resolver re-exports it). Section C selects the rule's fields and skips any row the rule refuses (legacy MDX,
   non-current or unpublished version, inactive unit), so it can no longer list a URL that would 404.

Gate `LEARN-CANONICAL-L1` (`scripts/test_learn_canonical_l1.cjs`, offline list): each method with the unit read forced to
error, throw and return a non-list; the result link rules (only a `/learn` path is trusted); the sitemap run with a mocked
client; 13 negative controls (mutated copies must fail). The gate fails on the pre-L1 code (checked: 0/8). F4-RESULT pin
updated to the new link call.

Release class: code only (resolver, result links, sitemap). L1 and L2 ship together; because L2 changed three
signed-in live checks, both ride the release train's **shared live dispatch** (owner 21 Dec 2026), no separate one.

## 4. L2: the Learn tab (built) and the links (next)

Owner answers (21 Dec 2026, mockup approved): "Learn" right after Home in the sidebar; topics without a lesson stay
listed ("Lesson coming soon" + "Practice 10"); phone bottom bar Home · Learn · Practice · Mocks · More (Current Affairs +
Mistake Vault under More). No migration.

**L2-1 Learn tab — built.** `/learn` (`app/(site)/learn/page.tsx`), loader `services/learning/learn-index.service.ts`,
pure model `lib/learning/learn-index.ts`, list + search `components/learning/learn-index-client.tsx`. Reads only what
exists: the student's exams (`fn_get_my_onboarding`, picks first, at most 3), the cached course data
(`learnCourseData` = the course service's published-only data in any launch state), `isCourseLive`, the servable master
lessons (`fn_servable_node_lessons`, QA test content never listed), own `user_lesson_progress`.

| State | What the tab shows |
|---|---|
| Course LIVE | every syllabus topic: lessons (Read / In progress / Not started, Open / Continue / Start) and coming-soon topics with "Practice N"; links keep `?course=` so the lesson ends with the next lesson |
| Course not live | "<exam> lessons are being written" + only the lessons that already cover that exam's topics |
| Not live, no lesson | "No lessons for <exam> yet" + "See all lessons" (`/learn?exam=all`) |
| No exam (or a visitor) | all lessons by subject + "Choose exam" |

- Exam picker only with 2–3 exams (`?exam=<slug>`, only the student's own exams). "Counts for" only for the student's own
  other exams whose course has the lesson. Search: every word in the lesson title or topic name, over the loaded lessons;
  "Search all exams" → `/learn?exam=all&q=…`.
- Hindi medium: the `/hi/learn` lesson when a Hindi version is published, else the English one tagged "Hindi coming soon".
  Lesson titles stay English (no Hindi titles are published yet).
- No lock and no Pro tag; the loader never reads access.
- Current-affairs topics are not listed in the tab (they are not lessons; Current Affairs is under More).
- "Choose exam": `/settings/exams` is ONBOARD-1 Phase C (not on main). Until it ships the card opens `/onboarding`
  (onboarding on) or `/exams`; flip `SETTINGS_EXAMS_READY` with that route (gate L2-07 checks they agree).
- `LEARN_INDEX_READY` is now true: Learn also appears in the visitor header (folded under More ▾) and the footer, per the
  NAV-1 rule.
- Spelling: decision 118 writes "Practise"; the site keeps one spelling (UX-FIX-1 X-10), so the labels read "Practice 10"
  and "Practice 10 on this topic".

**L2-2 lesson end — built.** "Practice N on this topic" (primary, the real count, at most 10) + "Next lesson: <name>"
(link) when the lesson is opened from a live course.

**Nav — built.** Sidebar Home · Learn · Practice · Mocks · Current Affairs · Mistake Vault; phone bar Home · Learn ·
Practice · Mocks · More (a native `<details>` sheet like the avatar sheet: focus, Esc, overlay). The centre "Today's mock"
button is gone (the Mocks list still shows today's daily mock first); Mistake Vault left the avatar sheet.

Gates: LEARN-CANONICAL-L2 (13 checks, 23 negative controls; L2-12 keeps Home's one-tap mocks entry, below); NAV-1, BRAND-ICONS-1, BRAND-2, UX-FIX-1, LANDING-1,
F2-PRACTICE re-pointed (rules kept); PAGE-AUTH and SEO-1 list `/learn` as a public page; ADMIN-UX-9's byte pin of
`master-lesson-page.tsx` re-pinned (the lesson end only); the signed-in live checks (NAV-1 student S-3/S-4 + the More
sheet, COURSE-UX-1 U-4) re-pinned offline, run only in CI.
**Security gate pin (owner approved 21 Dec 2026):** SERVICE-ROLE-RPC-GRANTS pins one new call —
`service_role services/learning/learn-index.service.ts fn_servable_node_lessons` — the same function through the same
client as seven pinned callers (master-lesson, topic-canon, coverage, …); a published-only read, cached with the "learn" tag.
**Route budget:** `/(site)/learn/page` capped at 116.5 KiB (owner 21 Dec 2026: measured 118,785 B = 116.0 KiB + 0.5 KiB).
**Spelling:** "Practice" kept (owner 21 Dec 2026), one spelling per UX-FIX-1.
**Today's mock after the centre button (owner check, 21 Dec 2026):** the centre "Today's mock" button never opened today's
mock directly — it opened `/mock-tests` (fallback, backlog NAV-TODAY-MOCK-1), which lists today's daily mock first. Every
student keeps one-tap entries to the same page: Home's "Take Mock Test" card (rendered with no condition) and the phone
bar's Mocks tab (whatever the flags). L2-12 pins both, so the DESIGN P2 rebase cannot drop them silently. When
NAV-TODAY-MOCK-1 builds `/mock-tests/today`, that card is where the direct link goes.
**Release (parked):** rebase onto main after DESIGN-V2-1 P2 lands (dashboard, nav and shell files are shared: re-run
L2-11/L2-12 and the nav gates after the rebase), re-measure the `/learn` cap, offline list + all four server-checks modes,
push on "release", then the train's shared live dispatch covers NAV-1 student, COURSE-UX-1 U-4 and BRAND-ICONS-1 pages.

**L2-3 Every link to the canonical home.**

| Link | Today | L2 |
|---|---|---|
| Test-result "Learn more" | **direct `/learn` (L1)** | done |
| Mistakes "Learn more" | `/learn` via the resolver | done; keep the gate |
| Links inside a lesson (`[[node:…]]`, practice links) | `/learn/topics/<topicId>` → redirect | link the lesson's own `/learn` path when the node has a lesson |
| `/articles/<slug>` related links | `/articles/<slug>` | the resolver's href |
| `/learn/topics/<id>` empty state "Browse study notes" | `/articles` | the Learn tab (signed in) or the exam course page |
| Current-affairs related learning | unit documents only (lookup joins `learning_units!inner`) | the lookup and the CA page list master lessons too (0 mappings today) |
| Recommendations / dashboard next step | `/learn` (next-step) | done; the Learn tab reuses it |
| Exam Bridge | **not found in the repo** | owner to name the surface |
| Admin (lessons, master tree) | admin pages | check each admin "view lesson" link opens `/learn` |
| Sitemap | `/learn` + `/hi/learn`; section C servable-only (L1) | done |

Gates for L2: the Learn tab with fixture data (no live sign-in, see the lanes rule); every link above resolved to `/learn`
or `/hi/learn` for a master lesson; route budgets; all four server-checks modes before the push request.

## 5. L3: enforcement and retirement (owner approval for each step, #100)

Each step is its own lane with Step 0 → approval → build. Steps that change the database follow the migration runbook
(backup, TLS check, dry run, apply, verify, ledger) and get one live dispatch.

- **L3-1 All lessons free, enforced.** A database guard so a `LESSON` policy can only be FREE (and `fn_access_tier`
  returns FREE for `LESSON` whatever the row says), plus removing `LESSON` from the admin access panel kinds. Decide
  together whether `TOPIC` stays (it governs practice, not lessons). Migration + security gate → live dispatch.
- **L3-2 Old URLs.** Permanent redirects: `/articles/<slug>` of a retired unit document → its topic's master lesson (or
  the topic page when there is none); `/learn/topics/<id>` keeps redirecting; `/courses/*` → the exam course pages. A
  redirect map is built read-only first and shown to the owner.
- **L3-3 Retire the unit-document path in code.** Remove the unit read from the resolver (the L1 helper makes this a
  delete), `/articles` index, sitemap section C, the CA lookup's unit join, `curriculum-coverage.service` (no caller),
  the admin `lessons/legacy` page, the content studio unit paths, the importer and AI-context unit paths. Code only.
- **L3-4 Retire the old course runtime.** `/courses` pages, `/api/courses/complete-lesson`, `fn_complete_course_lesson`,
  the playback function, the `COURSES` nav item and flag, and the one `search_indexes` row. Database part needs approval.
- **L3-5 Move the empty stores to `retired`** (as migration 073 did): `learning_units` (after L3-3), `course_lessons`,
  `courses` and their progress tables, `learning_content_artifacts` / `learning_assets` / bindings, `search_indexes` and
  its refresh function. Constraints to handle first: `current_affairs_learning_mappings.learning_document_id` is NOT NULL
  with ON DELETE RESTRICT; the `chk_learning_documents_document_type` check and the NODE / unit XOR rule.
- **L3-6 RETIRED-CLEANUP:** drop the `retired` schema tables only with the owner's explicit approval
  (`docs/database/rollback/073_rollback.sql` depends on them).
- **L3-7 One lesson per topic per language, immutable versions: prove, don't build.** Already in the database:
  `uq_learning_documents_node_lesson` (one lesson per node), `uq_document_versions_one_current_per_language`, and the
  published-version guards (`trg_prevent_published_version_mutation`, deletion guard). L3-7 adds one live gate that pins
  all three, so a later migration cannot drop them silently.

## 6. Open items for the owner

1. ~~The Learn tab mockup~~ approved 21 Dec 2026; ~~fixture screenshots~~ and the rpc pin approved 21 Dec 2026.
2. "Exam Bridge": which page or feature this is (nothing by that name in the code).
3. L3-1 scope: `LESSON` only, or `TOPIC` too.
4. Approval, step by step, for L3.
