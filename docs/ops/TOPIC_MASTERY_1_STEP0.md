# TOPIC-MASTERY-1 — Step 0 (read-only)

31 Dec 2026 · base `main` c0ab0885 · branch `docs/topic-mastery-1-step0` (local, unpushed).
Scope: real per-topic data for the UI-0 status chip and the topic rail steps 2–5 (decision #112). **Nothing is built,
no database was touched** (no query, no backup, no gate). Row counts below come from counting lines in the newest local
backup (`pre-195`, 30 Dec); no row contents were read or printed. **STOP for the owner.** The DB slot is CA-8.4's; this
lane's migration takes the next free number after CA-8.4 applies.

## 1. Short answer

- Every answer a student gives already lands in a per-user table with a clean topic key: each of the 1,315 questions
  points at one of 89 TOPIC nodes (`questions.canonical_topic_id`, all `node_type = TOPIC`). So per-topic data can be
  built **without a new data store**: it is a read over existing tables.
- A dormant table `user_topic_mastery` exists (0 rows, **no writer anywhere**), but `/performance` and
  `fn_generate_daily_recommendations` already read it. Filling it would silently switch on those old readers.
  **Recommendation: leave it alone** and add a new read function.
- **Recommended plan: one read RPC `fn_topic_status(p_topic_ids uuid[])`**, computed when a page asks, for that page's
  topics only. It adds **zero work to mock submit**, so it costs nothing in the 11:00 spike. No new table, so no new
  personal-data store for account deletion or export. Thresholds sit in one admin config row in the existing
  `premium_system_configs`, with the defaults in code.
- What needs a migration: just the RPC (a new SECURITY DEFINER function, so the SECDEF pins move in the same change).
  No table, no index, no backfill.

## 2. Where the data lives

| Source | Table (rows on 30 Dec) | Topic key | Write path | Owner read (RLS) | Use |
|---|---|---|---|---|---|
| Topic practice, diagnostic, Memory Lock answers | `practice_answers` (4) — `mode` TOPIC / DIAGNOSTIC / MEMORY_LOCK, `is_correct`, `answered_at`, unique per (user, set, version) | `question_id` → `questions.canonical_topic_id` | only `fn_check_practice_answer` / `fn_memory_lock_answer` (SECDEF) | own rows SELECT | accuracy, "practised", "revised" |
| Mock answers | `attempt_answers` (0) → `test_attempts` (0, `user_id`, `status`, `is_practice`, `submitted_at`) | `question_version_id` → `question_versions.question_id` → `questions.canonical_topic_id` | `is_correct` is set **only at submit** (`AssessmentService.submitTestAttempt`, `services/assessment.service.ts:1690`, a per-answer UPDATE loop) | own via attempt | accuracy, "mocked" |
| Mistake Vault + Memory Lock schedule | `user_mistake_vault` (3) — `lifecycle_status`, `mastered_at`, `ml_state`, `ml_due_at`, `ml_last_result`, `ml_last_reviewed_at`, `consecutive_correct_in_remediation`, `last_practiced_at` | `topic_id` (copied from `questions.canonical_topic_id` by `fn_record_mistake_occurrence`), index `(user_id, topic_id)` | canonical writer + ML trigger | own rows SELECT | "revised", open mistakes |
| Mistake occurrences | `user_mistake_occurrences` (3) | via `question_id` | canonical writer | own | not needed (the vault already sums them) |
| Mistake drills | `user_mistake_drills` (0) — answers only in `questions_data` JSON | `topic_id` (optional) | `fn_submit_mistake_drill` | own | correct drill answers show up as vault `last_practiced_at` + streak; no per-answer rows |
| Lessons | `user_lesson_progress` (5) — per (user, document, language), status COMPLETED | `node_id` (TOPIC **or SUBTOPIC** node) | `fn_lesson_progress_save` | own | "learned" (the only step UI-0 has today) |
| Lesson quick checks | `lesson_quick_check_attempts` (12) | `document_id` | lesson RPC | own | **not counted** (asked straight after reading; would inflate accuracy) |
| Topic test starts | `topic_test_starts` (0) | `topic_id` | MOCK-RULES 2a limit counter | — | not needed (a topic test is a TOPIC-mode practice set, R3) |
| Dormant | `user_topic_mastery` (0), `user_mastery_history` (0), `spaced_repetition_schedules` (0) | — | **none** | own SELECT | do not use (see §1) |
| Admin config | `premium_system_configs` (key/value, decision #84 pattern) | — | service role + `admin_audit_logs` (`services/admin-premium.service.ts`) | authenticated SELECT, admin-read policy | thresholds |

Excluded on purpose: Current Affairs 10 (time-sensitive questions are kept out of topics already), quiz battles,
flashcards, the per-attempt "weak topics" of the result page (`lib/assessment/result-ux.ts:200`, min 2 per topic; it
stays as it is).

**Topic key:** `canonical_taxonomy_nodes.id` with `node_type = TOPIC` (89 today, 273 SUBTOPIC, 5 SUBJECT). Questions
use it directly. Lessons can hang on a SUBTOPIC, so "learned" rolls subtopic lessons up to their parent TOPIC.

## 3. Proposed status definitions (decision #112)

All numbers are admin config (§6); defaults shown. **Accuracy** = over the **latest answer per distinct question** in
the window, from practice, diagnostic, Memory Lock and submitted mocks (practice re-attempts included; in-progress
mocks never count). "Latest answer per question" stops one question repeated ten times from making a topic look strong,
and lets a correct Memory Lock answer replace the old wrong one, which is what revision is meant to show.
**Trend** = accuracy of the last 5 raw answers in the topic minus the 5 before them.

| Order | Status | Rule (defaults) |
|---|---|---|
| 1 | **Not started** | no answer in the topic ever, and no lesson of the topic started |
| 2 | **Not enough data** | fewer than **10** distinct questions answered in the last **90** days (10 distinct ⇒ at least 10 raw answers, so the trend is always known when a label shows) |
| 3 | **Mastered** | accuracy ≥ **85 %** over ≥ **20** distinct questions **and** rail steps learned, practised, mocked and revised all done **and** no Memory Lock item of the topic overdue |
| 4 | **Strong** | accuracy ≥ **75 %** |
| 5 | **Improving** | accuracy 55–74 % with a trend ≥ 0 (not getting worse), **or** accuracy < 55 % with a trend ≥ **+10** points |
| 6 | **Weak** | everything else: below 55 % without a +10 trend, or 55–74 % and getting worse |

The first rule that matches wins. Mastered can fall back to Strong (the window moves), so it never sticks on a topic
the student has stopped revising.

## 4. Proposed rail steps (learned → practised → mocked → revised → mastered)

Steps are milestones (ever, not windowed). UI-0's rule stays: `true` = done, `false` = not yet, `null` = not drawn.

| Step | Done when (defaults) | `null` when |
|---|---|---|
| learned | every **published** NODE_LESSON on the topic node and its active subtopic nodes is COMPLETED (either language) | the topic has no published lesson |
| practised | ≥ **10** distinct questions answered in TOPIC-mode practice | — |
| mocked | ≥ **3** topic questions answered in submitted mock attempts | — (see decision D5) |
| revised | ≥ 1 correct answer on a topic question at least **3** days after the student's first answer in the topic, from any source: Memory Lock, drill (vault `last_practiced_at` with a streak), practice or mock | — |
| mastered | status = Mastered | — |

## 5. Computation plan and cost in the 11:00 spike

The spike: the monthly All India Mock starts at 11:00 IST, late entry to 11:15, results at 13:00
(`MOCK_RULES_2_STEP0.md` §8). During it, students are in the mock player and then on the result page. Submit is already
the heavy step: it updates every answer one by one.

| Option | How | Spike cost | Freshness | New personal data | Verdict |
|---|---|---|---|---|---|
| A. View | SQL view over the raw tables | 0 at submit; work on every read | live | none | rules (latest per question, trend, config) are awkward in a view, and RLS on `questions` would hide answers on questions later unpublished |
| **B. Read RPC** | `fn_topic_status(p_topic_ids uuid[])`, SECURITY DEFINER, `search_path ''`, `auth.uid()` only, at most 200 topics a call, fixed error codes, EXECUTE for authenticated only | **0 at submit**; a bounded read only on pages that show chips (Learn, Practice, Today), **not** the player or the result page | live | none | **recommended** |
| C. Nightly table | Worker cron (the existing `30 20 * * *` = 02:00 IST trigger) fills `user_topic_status` | 0 in the spike | up to 24 h stale: "I just practised and nothing changed" | yes: a new table for account deletion (181/188) and export | keep as phase 2 only if B is measured too slow |
| D. Update at submit / per answer | trigger or upsert in submit | **adds ~10–20 upserts to every submit, at 11:00–13:00** | live | yes | rejected |

**Cost of B.** Per call it reads the caller's own rows only, on indexes that already exist:
`practice_answers (user_id, answered_at)` and `(user_id, question_id)`, `test_attempts (user_id, started_at)` →
`attempt_answers (attempt_id)`, `questions (canonical_topic_id)`, `user_mistake_vault (user_id, topic_id)`,
`user_lesson_progress (user_id, …)`. A heavy student over 90 days (~3,000 practice + ~2,000 mock answers) is a few
thousand index rows: a few milliseconds, no writes, a small result (one row per topic). Today's data is tiny (4 practice
answers, 0 mock answers), so there is nothing to backfill. The build lane measures it: `EXPLAIN ANALYZE` on a heavy
synthetic student inside the gate's rolled-back transaction, budget p95 < 50 ms. If it misses, go to C.

**Not cached across users** (per-user data). The result page keeps its own per-attempt weak topics and does not call
the RPC, so 13:00 sees no extra load.

## 6. Thresholds as admin config

One row in `premium_system_configs` (domain GLOBAL), the same pattern as Courage Studio settings
(`lib/admin/studio-settings.ts`): a missing or invalid row means the defaults in code.

```
TOPIC_MASTERY_RULES = {
  window_days: 90, min_answers: 10, trend_block: 5,
  weak_below: 55, strong_from: 75, mastered_from: 85, mastered_min_answers: 20,
  improving_delta: 10, practice_min: 10, mock_min: 3, revise_gap_days: 3
}
```

- The RPC reads the row itself (it is SECURITY DEFINER), so clients and the RPC always agree.
- Admin edit on `/admin/system` (Settings): ranges checked (`weak_below < strong_from ≤ mastered_from`,
  `min_answers ≥ 2 × trend_block`), each change written to `admin_audit_logs`, like the premium config write.
- **DEPLOY-BEFORE-ACTIVATE:** the row is written only after production runs the code that reads it; until then the
  defaults apply.

## 7. RLS and security

- No table is added and no grant changes on the source tables. The RPC returns only the caller's own topics, for
  `auth.uid()`; anon gets nothing (EXECUTE revoked from PUBLIC and anon).
- It is SECURITY DEFINER on purpose: under the caller's RLS, answers on a question that was unpublished later would
  vanish from the count. It reads answers by `user_id = auth.uid()` only, and never returns answer keys or other users'
  data.
- The new SECDEF function moves the SECDEF-RATCHET and SECDEF-total pins in the same change; SERVICE-ROLE-RPC-GRANTS
  pins the new `.rpc` client.
- It reads personal data and is a security-relevant function, so its release takes one live dispatch (SPEED-RULES-1).

## 8. What needs a migration (after CA-8.4)

| Item | Migration? |
|---|---|
| `fn_topic_status` (+ its grants) | **yes**, one file, next free number after CA-8.4 |
| Config row `TOPIC_MASTERY_RULES` | no (an admin write after deploy; defaults in code meanwhile) |
| Table / index / backfill | no |
| `user_topic_mastery`, `user_mastery_history`, `spaced_repetition_schedules` | not touched; retiring them (and moving `/performance` off `user_topic_mastery`) is a separate backlog item |

Proposed lanes:

1. **TM-1a (DB):** migration + live gate `scripts/live/test_topic_mastery.cjs` (statuses at each boundary, latest per
   question, trend, rail steps incl. subtopic roll-up, own-rows only, anon refused, config fallback, the timing check),
   SECDEF pins, regenerated types. Release with one live dispatch.
2. **TM-1b (UI):** feed `StatusChip` and `TopicRail` steps 2–5 on the UI-0 surfaces (after UI-0 is on main), plus the
   admin editor. UI-only release, no dispatch.

## 9. Owner decisions needed

| # | Question | Recommendation |
|---|---|---|
| D1 | Computation: read RPC (B) or nightly table (C)? | **B**; C only if the measured p95 misses 50 ms |
| D2 | Leave `user_topic_mastery` dormant and add a new RPC, or fill the old table? | **Leave it**; backlog its retirement |
| D3 | Accuracy: latest answer per distinct question, or every answer? | **Latest per question** |
| D4 | A topic with answers, but none in the last 90 days: "Not enough data", or keep the last label? | **"Not enough data"**, rail steps stay, copy "Practise again to refresh" |
| D5 | "Mocked" for a topic that no published mock covers: "not yet" or not drawn? | **Not drawn** (`null`) while no published mock contains a question of the topic |
| D6 | Default numbers in §3/§4 (10 / 90 days / 55 / 75 / 85 + 20 / +10 / 10 / 3 / 3 days) | accept as defaults; tune later on `/admin/system` |
| D7 | Answers on a question with an accepted wrong-key errata report | **exclude them** (the vault already revokes those mistakes) |

## 10. Not done / risks

- No live measurement: the cost in §5 is reasoned from indexes and volumes. The build lane measures it.
- Diagnostic answers count toward accuracy but not toward "practised"; Memory Lock answers only cover vault items, which
  is why accuracy takes the latest answer per question.
- Drill answers are only in JSON; "revised" sees them through the vault. A per-answer drill row would be a separate change.
- Lesson coverage: `learned` depends on lessons being published per topic; with few lessons today most rails show no
  first segment, which is honest.

## 11. TM-1a build (owner approval 31 Dec 2026: D1–D7 as recommended)

Branch `feat/topic-mastery-1a` in `C:/cl-topic-mastery-1`, local only. Nothing has touched the project database.

**Migration 197** `20261231000197_topic_mastery_status.sql` (number after CA-8.4's 196; applied only after CA-8.4's DB
window closes and the owner says "go DB"). It adds one read function, `fn_topic_status(p_topic_ids uuid[])`, and nothing
else: no table, no index, no change on the submit or result paths.
- Preflight: required columns, the 9 access-path indexes (owner's index check: all exist, none added), the function must
  not exist (a re-apply is refused). Post-check: SECURITY DEFINER, STABLE, `search_path ""`, one overload, EXECUTE
  authenticated only, no write statement, no answer-key table, every personal-table read filtered by `auth.uid()`.
- Returns `{success, code, rules_source, rules, topics[]}`; per topic: status (decision #112), answered, correct,
  accuracy, trend, last_answered_at, steps {learned, practiced, mocked, revised, mastered}. Codes: NOT_SIGNED_IN,
  TOO_MANY_TOPICS (> 200 ids), OK. Ids that are not active TOPIC nodes are dropped.
- Rules: the TOPIC_MASTERY_RULES row of `premium_system_configs` (GLOBAL, enabled, all 11 keys integers in range and
  weak < strong ≤ mastered, min ≥ 2 × block, mastered_min ≥ min), else the §3/§4 defaults. No row is written in TM-1a
  (DEPLOY-BEFORE-ACTIVATE; the admin editor is TM-1b).
- Definitions used: submitted attempt = submitted / auto_submitted / completed / evaluated (the app's own list);
  accepted wrong key (D7) = INCORRECT_ANSWER report in VERIFIED or RESOLVED; published mock (D5) = status published, not
  dynamic; published lesson = NODE_LESSON, PUBLISHED, with a current published version; Memory Lock overdue = due before
  today's India-time midnight, never a time-sensitive question.
- **Owner confirmed (1 Jan 2027):** a rail step that is not drawn (`null`: no published lesson, no covering mock) does not
  block Mastered.

**Plan stability (found while measuring).** On the local copy, after rolled-back fixture rows and autovacuum, the planner
saw empty tables (relpages > 0, reltuples 0 → 1 row everywhere) and picked quadratic plans: 190 s, 1.2 s, 0.4 s per call.
The function now reads the caller's own rows first, resolves question → topic by per-row primary-key lookups, and
materialises every per-topic piece. In that forced state it stays fast (below).

**Measured (local copy of the project schema, 12-core laptop, server-side time per call, 20 topics):**

| Case | p50 | p95 | max |
|---|---|---|---|
| Realistic student (~200 answers, 20 topics), alone | 6–9 ms | 7–14 ms | 14–28 ms |
| Heavy student (~3,300 answers), alone | 29–42 ms | 37–48 ms | 38–61 ms |
| Realistic, real statistics (ANALYZE) | 15.8 ms | 18.8 ms | 21.8 ms |
| Realistic, forced empty statistics | 8.7 ms | 12.5 ms | 19.1 ms |
| Heavy, forced empty statistics | 53.2 ms | 106.5 ms | 131.4 ms |
| Realistic, 8 concurrent sessions nonstop | 12.0 ms | 18.1 ms | 39.1 ms |
| Realistic, 16 concurrent sessions nonstop | 10.7 ms | 21.8 ms | 34.8 ms |
| Realistic, 32 concurrent sessions nonstop (CPU saturated) | 12.6 ms | 31.9 ms | 84.7 ms |
| Heavy, 32 concurrent sessions | 75.8 ms | 128.3 ms | 185.2 ms |

Target (realistic, p95 < 50 ms, also under load) is met, so no nightly-table fallback is proposed. The load test ran
only on the local copy; owner 1 Jan 2027: no load test against the project database.

**Gate TOPIC-MASTERY-197-LIVE** (`scripts/live/test_topic_mastery_197.cjs`, class security; CI shard db before
EXAM-CATEGORIES-LIVE, estimate 90 s / cap 240, `passed` 28 in the default mode): one rolled-back transaction, 20 QA
topics, 272 QA questions, QA node lessons, one QA fixture mock (cycle 2073), stub students. 35 checks with `--local` /
`--pre`: shape and grants (anon / service_role 42501), indexes, codes, 17 status / step cases (D3, D4, D5, D7 each),
isolation between students, rules row valid / invalid, cost, rollback round trip, and 6 negative controls (caller
filter dropped, D3 off, D7 off, anon grant, no minimum, in-progress attempts counted), each caught. `--load=<n>` adds n
concurrent sessions and enforces 50 ms.

**Pins — owner's named OK given 1 Jan 2027 for cd077978 (security gates, separate commit):** SECDEF allow-list +1 (`fn_topic_status`,
class A, authenticated, `search_path ""`, pending 197; max total 162 → 163, client_executable_callable / A 79 → 80) with
its rule line; mirror gates ADMIN-QA-EXCLUDE, CA5-COURSES, MOCK-MEDIUM, MOCK-SAFETY, ONBOARD-1, ONBOARD-1-C,
QUESTION-SUBTOPIC-MAP, RBAC-179, RBAC-180, SECTION-CHOICE-GROUP, SEC-HARDEN-167. Also changed (lane commit): CI-LEAN-2
order / groups / budget, CI support CANON, live-gate caps, CI-SPEED-1 pin, gate classes, EXAM-INTAKE-E2 L-0a (+197, placed ABOVE the 195 line as CA-8.4's 196, owner
1 Jan 2027, so CA75-RESILIENCE stays unchanged — the first CA75-RESILIENCE edit was refused and reverted),
LIVE-ISOLATION evidence line (`_qa-mock.cjs:103 → 106`, owner OK 1 Jan 2027).

**Next (in order):** CA-8.4's DB window closed → CI-DB-WAIT → backup → TLS check → `--pre` → dry run → STOP for
"go DB" → apply → verify → remove the pending marker → "release" → one live dispatch. TM-1b (UI feed + admin editor)
waits for UI-0 on main.

### 11.x Applied (1 Jan 2027)

Migration 197 was applied to the project database at 10:09:18Z, after UI-0's push and deploy, with CI idle, a fresh verified
backup (`pre-197-topic-mastery-apply-2027-01-01T10-07-38-resilient`) and a clean TLS check. Verified on the project:
md5(pg_get_functiondef) 6ab0bdc4914bbb6b792bf2f27798c0d9 (equal to the local copy), SECDEF 163 / 80 / 80 (SECDEF-RATCHET 8/8),
anon and service_role refused (42501), TOPIC-MASTERY-197-LIVE post-apply 28/28 (p95 realistic 6.7 ms, heavy 41.6 ms).
The allow-list's pending_migration marker is removed.
