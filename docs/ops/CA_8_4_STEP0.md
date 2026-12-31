# CA-8.4 — Step 0 (read-only), 31 Dec 2026

Lane: AI-drafted MCQ per important story → human approval → canonical question bank (time-sensitive) → Daily 10Q →
"Save to revise" (Memory Lock). Also CA-QUIZ-READER-FAILSAFE and CA-QUIZ-TEMPLATE-FK.
Worktree `C:/cl-ca-8-4`, branch `feat/ca-8-4` from origin/main 79cfbfd6. Nothing written, no DB action, no CI touched.

**Status: STOP — two owner gates hit (AI provider choice; mapping change on published stories) + 7 decisions below.**

## 1. What exists (CA-4 code)

| Piece | Where | State |
|---|---|---|
| Daily 10Q engine | `services/current-affairs-daily-quiz.service.ts` (669 lines) | Rules are right on paper: same-day → same-week (Mon–Sun) backfill, exactly 10, else `SHORTAGE_BLOCKED`, dedupe, publish re-checks. **Broken in production** (below). |
| Admin routes | `app/api/admin/current-affairs/quiz/{eligibility,generate,publish}/route.ts` | Call the service without a `db` → default adapter. |
| Admin UI | `components/admin/current-affairs/current-affairs-quiz-modal.tsx` | Exists. |
| Student entry | hub card `current-affairs-daily-quiz-card.tsx` (shown only when published), day page "Start quiz", story page link, study plan (`ca-daily-<today>` slug) | All go to the normal mock player `/mock-tests/<id>`; CA10 = one attempt per IST day (193). CA10 mocks never show in the mock list (`assessment.service.ts:900`). |
| Story → question link | `current_affairs_question_mappings` (article_id, question_id, display_order; UNIQUE pair; public SELECT when article PUBLISHED; writes service_role) | **Article-level, not version-level.** Written only by the importer (new drafts) and `saveDraft` via `mapping-save.ts`. No code creates questions from stories. |
| Memory Lock | `user_mistake_vault` (UNIQUE user+question), RPC `fn_memory_lock_add` (194), action `app/(site)/memory-lock/actions.ts`, button `components/memory-lock/add-to-memory-lock-button.tsx` | Questions only (no article items). No new table needed. |
| Question bank | `questions` / `question_versions` (DRAFT → IN_REVIEW → APPROVED → PUBLISHED) / `question_options` / `question_answers` (explanation_md) / `question_version_authoring` (origin, created_by, reviewed_by) | Full review lifecycle + queue exist (`questions.review` / `questions.publish`, second-reviewer setting). Origin `AI_EXTERNAL` exists and the queue already labels it "Generated with AI". |
| AI | `services/ai/*` (provider interface, model registry still lists Gemini, mock provider) | **No in-app model call exists.** `wrangler.jsonc` has no Workers AI binding. "Existing Workers AI" = adding an `ai` binding to the same Worker / account. |

## 2. Bugs found (all verified in source)

1. **CA-QUIZ-READER-FAILSAFE (confirmed, worse than the entry):** `createDefaultDbAdapter` knows none of the quiz's SQL,
   so in production every quiz read returns 0 rows: eligibility is always `SHORTAGE_BLOCKED`, and the existing-mock
   lookup is always "none" (a second Generate would hit the slug). Both read errors are swallowed (L69-81, L126-133);
   `current-affairs.service.ts:786-797` also turns an exception into `SHORTAGE_BLOCKED`.
2. **CA-QUIZ-TEMPLATE-FK (confirmed):** the Supabase path inserts `exam_cycle_id = pattern_id = <exam id>` (L409-421) →
   23503. Both columns are NOT NULL. That insert also omits `mock_kind`, so it would get 193's temporary `'OTHER'`
   default → the CA mock would **leak into the full-mock list** (the list hides only DAILY / CA10). The `db` path picks
   *any* active template (`LIMIT 1`, L294).
3. **Time-sensitive conflict (new):** `questions.time_sensitive` today means "served nowhere". `fn_qf_version_is_servable`
   (190 body) refuses it, so a time-sensitive CA question is refused by the Daily 10Q SQL (`q.time_sensitive = false`, L117),
   the `mock_questions` guard trigger (QF_INVALID_KEY_IN_TEST), `fn_memory_lock_add` / `_answer` and practice. There is
   **no stale / expiry column** anywhere. → "time-sensitive, out of mocks once stale" needs a migration.
4. **Audit inserts use wrong columns** (L511-517, L644-650: `user_id, action, target_entity_type…`; the table has
   `actor_id, action_type, target_entity, target_id`) → every quiz audit row fails (only reported). Fix in lane.
5. **Admin story detail read** (`admin-current-affairs.service.ts:429-441`) selects `question_versions.content_body`
   (no such column) → the read errors and the drawer shows 0 question mappings. Fix in lane (the review screen will show the MCQ).
6. **Memory Lock "encountered" rule:** `fn_memory_lock_add` adds a question only if the student already answered it
   (practice, or a submitted mock incl. CA10), and only with the Pro feature `MEMORY_LOCK`. A "Save to revise" button on
   a story page for an unseen question would always fail `NOT_ENCOUNTERED`.
7. Minor: SQL reads sort `importance_tier ASC` alphabetically (LOW before MEDIUM), e.g. `current-affairs.service.ts:88`. Backlog only.

Not verified offline: whether the CA mock passes `trg_mock_tests_publish_guard` (`fn_mock_build_state(...).complete`); a
rolled-back live check in Build covers it.

## 3. STOP 1 — AI provider (owner chooses)

| Option | What | Cost | Notes |
|---|---|---|---|
| **A (recommended)** Workers AI, `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, JSON mode | `"ai": { "binding": "AI" }` in `wrangler.jsonc`; called server-side only from the admin route | ~120 neurons per draft (≈1.5k tokens in, 0.4k out) → ~80 drafts/day inside the free 10,000 neurons/day; beyond that $0.011 / 1,000 neurons ≈ $0.0013 per draft, on the existing Cloudflare bill | The only larger model on Cloudflare's JSON-mode list (pricing page 23 Dec 2026). Schema adherence is not guaranteed → strict parse, reject on mismatch. No new account, key or vendor. |
| B | Copy-prompt / paste-reply (the existing AI_EXTERNAL / Cycle-prefill pattern) | 0 | No binding, no server call; slower for the reviewer. |
| C | Workers AI `gpt-oss-120b` or `llama-4-scout` | cheaper output | Not on the JSON-mode list → free-text parse only. |

With A: switch `CA_AI_DRAFT_ENABLED` (Worker var, OFF, exact `"true"`), activated only after the deploy (DEPLOY-BEFORE-ACTIVATE).
If the call fails or the switch is off, the reviewer can still type the MCQ by hand (same form). AI output handling
whatever the provider: story text sent as delimited data; reply parsed against a fixed schema (stem, 4 options A–D,
key, explanation ≥ 40 chars); control / bidi characters stripped and lengths capped; question Gate 2
(`MdxSecurityScanner` + citation sanitizer); options must be distinct; the writer can only create a **DRAFT** version
(gate proves no publish / approve call in the AI path); per-admin rate limit; model id + prompt hash in
`authoring_metadata`.

## 4. STOP 2 — mapping changes on published stories (CA-PREPUBLISH D3)

Linking an MCQ to an already-published story is a question-mapping change on a published story (the D3 lock in
`saveDraft` covers the `question` list too, and a direct insert would bypass it). Two ways:

- **M1 (recommended): draft + link the MCQ during story review, before the story's first publish.** The question goes
  into the bank as DRAFT and the mapping is saved with the story in the same `saveDraft` (unpublished story → no lock).
  Approving the question later changes the question's version, not the mapping. Fits "published-candidate story" and
  needs no CA-VERSION-MAPPINGS. Limits: a story that is already published (or a revision of one) cannot get / change its
  MCQ; a question rejected after the story published leaves a harmless mapping to a non-published question (the Daily
  10Q reads only PUBLISHED questions). Per the 28 Dec count there are 0 CA stories and the sync switch is OFF, so M1
  covers every story from the first publish. (Not re-counted today — Step 0 made no DB read.)
- **M2:** CA-VERSION-MAPPINGS lane first (version-scoped mappings, migration), then CA-8.4 links after publish.

## 5. Decisions needed (recommendation first)

- **D1 "important":** `importance_tier` CRITICAL or HIGH (feed score ≥ 6). Note: manual stories default to HIGH.
- **D2 exam + topic of a CA question:** `questions.exam_id` is NOT NULL and immutable; `canonical_topic_id` must be a
  taxonomy node. Recommend: exam = the story's exam mapping with the best display priority, topic = the story's primary
  taxonomy node; the reviewer can change both before saving.
- **D3 freshness (migration 196):** new `questions.stale_after date` (only with `time_sensitive`); a time-sensitive
  question is servable while `stale_after` is in the future (IST), never after; existing time-sensitive questions
  (`stale_after` NULL) stay "served nowhere". Window: `stale_after = news_date + N` — **N = 365 days** recommended
  (180 the alternative). While fresh it can enter the mock builder via the servable rule; app-side readers that filter
  `time_sensitive = false` (practice pool, adaptive, study plan, landing stats) stay as they are (excluding) → backlog
  CA-FRESH-READERS. Daily 10Q + Memory Lock queue switch to the freshness rule.
- **D4 approval path:** reuse the existing question review queue (IN_REVIEW → APPROVED → publish, `questions.review` /
  `questions.publish`, second-reviewer setting), with origin `AI_EXTERNAL` + `authoring_metadata.source = 'CA_8_4'`
  (no CHECK widening); the CA review drawer gets an MCQ panel (Draft with AI / edit / save as draft) and a link to the
  queue item.
- **D5 Save to revise:** **S2 (recommended)** — no change to `fn_memory_lock_add`: the button shows in the Daily 10Q
  result review (exists) and on the story page only once the student has answered that story's question; Pro rule
  unchanged (free users get the existing upgrade message; free / Pro is CA-8.5). S1 — a CA exception to "encountered"
  in `fn_memory_lock_add` (security function change; reveals an answer before the student's own quiz).
- **D6 CA quiz template:** created by the service with `mock_kind = 'CA10'`, fixed slug, and the real cycle + pattern of
  an **anchor exam the owner names** (config constant; the CA template is already exempt from the exam match). No cycle /
  pattern → `CONFIG_MISSING`, nothing written. Alternative: seed the row in migration 196.
- **D7 reader:** the quiz reads through the Supabase client with typed, paged reads (no SQL strings, no default
  adapter); any read error → `READ_FAILED` (never `SHORTAGE_BLOCKED`); the hub shows no card on `READ_FAILED`.

## 6. Plan (after the decisions)

- **Phase A — code only:** strict reader (D7), template fix (D6), audit columns, admin detail read, eligibility counts
  CA questions by freshness (after 196). Gate CA-8-4 (offline, negative controls: an exam id in cycle / pattern, a read
  error read as empty, a missing `mock_kind`, the old adapter put back).
- **Phase B — migration 196** (I hold the DB slot): `stale_after` + CHECK, `fn_qf_version_is_servable` freshness body,
  the import path sets `stale_after`, (S1 only: `fn_memory_lock_add`). CI-DB-WAIT → backup `pre-196 --resilient` → TLS
  → every live gate naming the changed functions `--pre`, one at a time → dry run → **your "go DB"** → apply → verify →
  ledger → types.
- **Phase C — AI draft + review + Save to revise** (provider per STOP 1; switch OFF; mapping per STOP 2).
- **Then:** offline N/N + server checks on the final head (HEAVY-LOCK) → prepush → push on "release" → deploy +
  anonymous check → **ONE live dispatch** (migration + admin writes). New live gate CA84-LIVE (rolled-back template +
  quiz insert, freshness rule).

Gate pins this lane would change (each needs your named OK at Build): IMPORTER-POLISH-B and REVIEW-STUDENT-FIXPACK
(assert `q.time_sensitive = false` in the Daily 10Q SQL), MOCK-SAFETY (writer allowlist), CA-8-3 (asserts "Save to
revise" is absent), servable-function md5 preflights in later migrations, SECDEF pins if a new SECURITY DEFINER
function is added, the CI list + `offline_added` for CA-8-4, CI-SPEED pin for CA84-LIVE.

Out of scope: student page restyle (UI-5), free / Pro + share / PDF (CA-8.5), CA-VERSION-MAPPINGS (unless M2).
