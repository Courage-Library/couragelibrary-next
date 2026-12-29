# PASSAGE-GROUPS P2b — Step 0 (read-only report)

**Status: ANSWERED, 29 Dec 2026 (§10). The K-14 fix + stopgap go first as their own small release; the P2b build waits for the "P2b · Practice" mockup approval and a DB turn.**
- Read on origin/main a107d560. That main includes P2a (192, released 28 Dec, dispatch 52294697159 green) and MOCK-RULES 2a
  (193, live).
- Branch `docs/passage-groups-p2b-step0` in `C:\cl-passage-groups`. Only this file is new.
- No database contact, no build, no script run. Two parallel read passes covered the SQL side and the app side; every
  claim this report rests on was then checked again in the code.
- Based on the P2 Step 0 report (`PASSAGE_GROUPS_P2_STEP0.md`, owner answers §9 of 27 Dec), the P2a build report and the
  approved mockup (rule 127, tab "P2 · Revise & practice").

## 0. Summary

1. **Urgent, before P2b: one P2a gate is a latent red (§1.1).**
   - QBKEY1 check K-14 (a security gate, run in every dispatch and nightly) counts **every** mock question in the database.
     It fails when one of them is not "servable". A set question is never "servable" (by design, P2a). The check has
     passed so far only because no real mock holds a set yet.
   - **The first nightly after a mock with a set is published goes red.**
   - Fix: a gate-only change (K-14 accepts the same rule the mock guard uses). No migration. It needs your OK by name.
2. **Two small P2a gaps students can hit once a mock holds a set (§1.2):**
   - Memory Lock counts a wrongly answered set question as "due" but never serves it.
   - The Mistake Vault card shows "Drill" for a set question, and the drill then fails with an error.
   - Both disappear with P2b. If P2b is not close, a tiny code-only fix closes them now.
3. **Recommended P2b shape: do NOT change `fn_qf_version_is_servable`. Widen only the 4 student answer / add / drill
   functions instead (§3).**
   - The P2 report planned to "lift servable". The read shows that the 192 mock builder, the readiness counts and 160's
     section counts all rely on servable meaning "never a set question". Lifting it would let set questions in as
     singles: sets cut, counted twice, publish refused.
   - Widening only practice answer, Memory Lock add / answer and the drill (to `servable OR
     fn_qf_passage_member_servable`, the rule the mock guard already uses) gives the same student result. It leaves the
     builder, battles and every mock gate untouched.
4. **A migration is needed** (4 SECURITY DEFINER bodies; same signatures, grants and classes; no new SECURITY DEFINER).
   It waits for the DB turn. The number is the next free one at that time; 194 is pencilled for CA-7.5b.
5. **Practice needs 5 decisions** (§4): which topic a set belongs to, sets bigger than the session, the diagnostic, the
   chooser, and the language toggle.
6. **Mockup:** the approved mockup has no practice-session screen with a passage. One new tab (desktop + phone) is
   proposed before the build (§7).
7. **Unchanged in P2b:** mocks (P2a), live tests (still refuse sets), battles, adaptive, Daily 10Q, lesson embeds,
   landing sample questions. Highlight, passage images, Hindi/English pairing and RC accuracy stay in P3.

## 1. Found in this read: P2a items to fix (independent of P2b)

### 1.1 QBKEY1 K-14 will go red when a mock holds a set (security gate)

- `scripts/test_qb_key1.cjs:757-765` (K-14, "mock start serves the mock's assembled questions") counts all rows of
  `mock_questions` in the database. It asserts `bad === 0`, where bad = `NOT fn_qf_version_is_servable(...) OR status
  <> 'published'`.
- Since 192, the builder puts set questions into mocks. They pass the mock guard through
  `fn_qf_passage_member_servable`, but they are, by design, not servable.
- QBKEY1 is in the security shard (`ci-gates.yml:1034`). It ran green in dispatch 52294697159, so no real mock held a
  set at that time.
- **Why GATE-SEARCH-WIDE did not catch it:** the search found every gate that names the changed functions, and they all
  ran green. K-14 passes as long as the data holds no built set, so a green run could not show the problem.
- **Proposed fix (gate only, your OK by name, #175):** K-14's "bad" becomes `NOT (fn_qf_version_is_servable(v) OR
  fn_qf_passage_member_servable(v)) OR status <> 'published'`. That is exactly the 192 guard rule.
  - Add a negative control: a set member whose passage version is no longer current still counts as bad.
  - K-6 (`set_served === 0`) stays as it is: servable itself still refuses sets.
- **Release:** gate file only. Offline list N/N and a green push run; the next nightly or dispatch is the proof. No DB
  write.
- **Until it is pushed:** please don't publish a mock built with a set, or expect the nightly to go red on K-14 (cause
  known).

### 1.2 Memory Lock and the vault "Drill" button (student-visible, only after a set is answered wrongly in a mock)

- **Memory Lock:** every vault row becomes a Memory Lock item due the next day (trigger in 095:96-113).
  - The overview (`lib/memory-lock/server.ts:38`) filters only time-sensitive, so a set question counts as "due".
  - The session (`loadPracticeQuestions`, `lib/practice/server.ts:185`) drops it. A student with only set items due sees
    "1 due", then "nothing due".
- **Vault card:** `components/mistakes/mistake-card.tsx:79` hides "Drill" only for time-sensitive questions.
  - For a set question the drill fails: `fn_generate_mistake_drill` checks servable (193:439) and the app says "None of
    the selected mistakes has a gradable published question".
- **Both are solved by P2b** (§3), which serves these with their passage.
- **If P2b is not close:** a code-only stopgap (hide "Drill" for a set question; leave set items out of the Memory Lock
  due count) can ride with the K-14 fix. No dispatch (UI only, SPEED-RULES-1).
- One wrong comment, recorded: `lib/mocks/passage-guard.ts:9` says Daily 10Q draws through servable. It actually uses its
  own SQL filter (`current-affairs-daily-quiz.service.ts:114-120`). The behaviour is correct.

## 2. Exact P2b scope

| Area | Today (P2a) | P2b |
|---|---|---|
| Mocks | sets served, max per section from the pattern (192) | **unchanged** |
| Live tests | refuse a mock with a set (create / freeze / start; `lib/mocks/passage-guard.ts`, pinned by PA-4) | **unchanged**, still refused |
| Topic practice | sets excluded (pool `server.ts:117-120`, payload `:181-185`) | **whole sets**, passage shown, set order kept, a set counts as n (§4) |
| Practice answer check | `fn_check_practice_answer` refuses a set question (167:619) | accepts a member of a published, current set (§3) |
| Memory Lock | set items counted as due but dropped (§1.2) | one question + its passage (fold), as in the vault |
| Mistake drill | set questions skipped (193:439); "Drill" button breaks (§1.2) | one question + its passage (fold) |
| Mistake Vault | passage fold (P2a) | unchanged; "Drill" works |
| Result / solution | passage (P2a) | unchanged |
| Battles, adaptive | closed (servable; adaptive app filter); both features OFF | **unchanged** (servable not changed, so no new exclusion needed) |
| Daily 10Q | own SQL filter, no sets | unchanged |
| Lesson embeds | refuse sets (LESSON-EMBED-SERVABLE) | unchanged |
| Public "questions" counter (landing) | set questions not counted (`lib/landing/public-stats.server.ts:75-78`) | **counted** (owner §9 answer 7) |
| Topic counts (chooser, lesson page, result "Practice topic" link) | `servableTopicCounts` excludes sets (`server.ts:120`) | count set questions (follow practice) |
| Landing sample questions | set-free (`:109`) | **stays set-free** (no passage on the landing page) |
| Hindi count, exam-topic PYQ total | **already count set questions** (and time-sensitive ones; no filter in 167:683 / `exam-topic.service.ts:103`) | no change needed for sets. The time-sensitive drift is old and separate; I can note it in the backlog |
| P3 (later) | — | highlight in the passage, passage images, Hindi/English pairing, RC accuracy in analysis |

## 3. The SQL side: why not "lift servable"

### 3.1 What relies on servable meaning "never a set question"

Functions whose **latest** body calls `fn_qf_version_is_servable` (190:815, INVOKER, owner-only ACL):

| Function | Where | What lifting servable would do |
|---|---|---|
| `fn_mock_section_pick` (singles list) | 192:106 | set members also come out as singles: sets cut, max-sets bypassed, a member written twice; `fn_mock_sets_whole` then fails and publish is refused |
| `fn_mock_build` | 192:176 (through the pick) | same |
| `fn_mock_eligible_counts` (singles) | 192:421 | set members counted as singles, even with max 0 |
| `fn_mock_section_counts` | 160:51 | same |
| `fn_qf_guard_mock_question_version` | 192:365 | any writer could add a lone set member (publish still refuses a broken set) |
| `fn_find_or_create_battle_room` (both overloads) | 167:348/364, 087:613/625 | battle rooms could draw lone set members without a passage |
| `fn_generate_custom_practice_session` | 087 (7 branches) | set members one by one, random, no passage (service_role only; the app does not use it) |
| `fn_check_practice_answer` | 167:619 | **wanted in P2b** |
| `fn_memory_lock_add` / `fn_memory_lock_answer` | 167:426 / 167:502 | **wanted in P2b** |
| `fn_generate_mistake_drill` | 193:439 | **wanted in P2b** |

Lifting servable means re-writing 6 other functions, including the 192 builder released yesterday, to keep sets out of
places that must not take them. It would also flip about a dozen pinned checks (§6.2).

### 3.2 Recommended: widen only the 4 functions P2b needs (one migration)

- `fn_check_practice_answer`, `fn_memory_lock_add`, `fn_memory_lock_answer` (all 167 bodies) and
  `fn_generate_mistake_drill` (193 body): replace `fn_qf_version_is_servable(x)` with
  `(fn_qf_version_is_servable(x) OR fn_qf_passage_member_servable(x))`.
  - `fn_qf_passage_member_servable` (192:61) is already live: the version is current and PUBLISHED, the question is
    published and not time-sensitive, the key is valid, and the passage version is current and PUBLISHED.
- Same signatures, grants and classes (all four stay SECURITY DEFINER, as today). **No new SECURITY DEFINER**; the
  SECDEF count stays 162.
- Preflight: refuse unless the four live bodies match their 167 / 193 md5. The rollback restores them byte for byte.
- `fn_memory_lock_servable_ids` (167:233) needs no change: it checks visible + encountered, not servable.
- The rate limits (30 answers a minute, 1,500 a day; 167:640) count each set question as one answer. A set of 5 is 5
  answers, which is fine.
- **The drill snapshot** stores `question_version_id` (193:417), so the app attaches the passage by version with the
  existing P2a reader. The snapshot itself does not need the passage text.
  - The drill snapshots the **current** version of the question, not the one answered. For a set, that means the current
    passage version, which matches the current question text. That is consistent.
- Builder, battles, guard, servable: **untouched**.

### 3.3 Free limits (193, switch OFF) and P2b

- The only daily practice limit counts Topic Test **starts** (3 per IST day when limited, `fn_start_topic_test`
  193:242-269). It does not count questions, so a set costs nothing extra. The diagnostic is never counted.
- The drill's Free window (the latest 20 vault rows) counts rows; a set question is one row.
- Mock limits are per attempt.
- So P2b needs no change to Free limits, and turning them ON later does not treat sets differently. MOCK-RULES2A-LIVE M-0
  keeps asserting the switch is OFF.

## 4. Topic practice: the shape and 5 decisions

### 4.1 How practice works today (`app/(site)/practice/session/page.tsx`, `lib/practice/engine.ts`)

- Session size `?n` = 5, 10 or 20 (default 10); the diagnostic is 10, round-robin across sections.
- Picking: questions never answered come first, shuffled; then the least recently answered (`engine.ts:43-52`).
  PRO-reserved questions are dropped one by one (`server.ts:131`).
- The runner (`components/practice/practice-runner.tsx`) shows one question at a time with "Question n of N" and an end
  card scored per question. Memory Lock uses the same runner.

### 4.2 Proposed P2b practice rules

- **Unit = a single or a whole set.** A set counts as its n questions towards the session size (mockup).
- **A set is never cut.** It is taken only if it fits the room left in the session. Otherwise it is skipped and singles
  fill the room. A set of 6 never enters a 5-question session.
- **Order:** units, not questions, go through the existing "never answered first, then least recently answered" rule. A
  set's "last answered" is its latest member answer. Inside a set, the questions stay in passage order.
- **PRO-reserved:** if any member is reserved, the whole set is left out (today reserved ids are dropped one by one,
  which would cut a set).
- **Screen:** the same layout rule as the mock console (owner §9 answer 8). From 1280 px the passage sits in its own
  column beside the question; below that it sits above the question, with "Go to question ↓". The line reads
  "Question 7 of 10 · Passage, question 2 of 5". Reuse `PassageBlock`.
- **End card:** unchanged, scored per question.

### 4.3 Decisions needed (§9 questions 3–7)

- **Which topic does a set belong to?** Passages have no topic (190, decided). The importer sets a topic per question; the
  mockup's RC-12 has rows in "Vocabulary in context" and "Reading comprehension". Options:
  - (a) a set is offered in topic T if **any** of its questions is in T, and the whole set is served, including members
    of other topics (recommended: no set is lost, and the end card's topic takeaways stay per question);
  - (b) only if **all** questions are in T (strict; mixed sets would never appear in practice).
- **Diagnostic:** keep sets out of the 10-question diagnostic (recommended: one set could fill half of it and skew the
  section balance).
- **Chooser:** the mockup shows a "Start set" card. Recommended: **no new button**. Sets mix into the normal 5/10/20
  topic session, and the chooser's counts include set questions.
- **Language toggle:** the runner's EN/HI toggle comes from per-question alternates. A set has one language. Recommended:
  no toggle on set questions in P2b (Hindi/English pairing is P3).
- **Memory Lock and drill:** one question with its passage folded ("Show the passage"), as in the vault and the mockup
  note "the same rule in Memory Lock and the drill". The set's other questions are not pulled in. Confirm.

## 5. Migration

- **Needed: yes.** It replaces the 4 bodies in §3.2. No table, no column, no grant. Rollback byte-exact.
- Waits for the DB turn (no window is open now), on your "go DB". Number: the next free one at that time (194 is
  pencilled for CA-7.5b in the backlog).
- One full live dispatch after the push: the release touches the database and 4 SECURITY DEFINER bodies (SPEED-RULES-1,
  OPS-LEAN-1).
- **The app side can be built and gated before the DB turn.** It needs the migration live before it is pushed
  (DEPLOY-BEFORE-ACTIVATE in reverse: without the migration the answer check would refuse set questions that practice
  starts to serve). Order: migration applied → push. Or both in one window, as for 192.

## 6. Gates

### 6.1 Gates that pin P2a behaviour and change in P2b (each needs your OK by name at the build, #175)

| Gate | Class | What changes |
|---|---|---|
| **SEC-HARDEN-167-LIVE SH-0b** (`scripts/live/test_security_hardening_167_live.cjs:235-251`) | security | pins md5 of `fn_check_practice_answer`, `fn_memory_lock_add`, `fn_memory_lock_answer` to the 167 "after" values; it must read the new migration's pins |
| **MOCK-RULES2A-LIVE** M-R (`--pre` md5 round trip) and NC-5 (anchors on the drill text) (`test_mock_rules_2a_live.cjs:376-386, 432`) | security | the drill body changes; anchors re-checked (the lesson from 192: run `nc-drift` / `stale-pins` before the apply) |
| **PASSAGE-GROUPS-P1 PG-07** (`scripts/test_passage_groups_p1.cjs:352-403`, controls 537-544) | data integrity | the practice filter `.is("passage_version_id", null)` goes away in `lib/practice/server.ts`; `P2A_READERS` gains the practice / Memory Lock / drill passage reader, under the same rule (embed through a version already held, never a direct passage read) |
| **QBKEY1 K-14** | security | §1.1 (urgent, separately) |
| **PUBLIC-STATS** S-4 / S-5 / S-6 (`scripts/test_public_stats.cjs:238-241`) | other | the landing count drops its passage filter (sets counted); the sample-questions filter stays, and its control stays |
| **COVERAGE-MAPPINGS-PAGING** CP-7 (`scripts/test_coverage_mappings_paging.cjs:315, 365-380`) | other | pins the exact `server.ts:120` filter line |

### 6.2 Gates that stay unchanged **because servable is not lifted** (they would all flip under "lift servable")

QBKEY1 K-6 `set_served === 0` and K-7 ACLs; PASSAGE-GROUPS-P1-LIVE P-1 / P-8; PASSAGE-GROUPS-P2A-LIVE B-0 / B-6 / B-7 /
NC-4; PG-06; PASSAGE-GROUPS-P2A PA-1; IMPORTER-POLISH-B B-13; REVIEW-STUDENT-FIXPACK (servable regex); MOCK-SAFETY-LIVE
MN-1 anchor and the ML-1 / ML-13 oracles; MOCK-MEDIUM-LIVE MM-3 / MM-6; FLAGS-LIVE, PAY1-B2B, PAY1-B3 fixture queries;
LESSON-EMBED-SERVABLE; PA-4 (live tests).

### 6.3 New gates

- **PASSAGE-GROUPS-P2B** (offline):
  - practice takes whole sets, never cut; a set never in a session too small for it; a reserved member drops the whole
    set; passage order inside a set; no set in the diagnostic;
  - opaque passage groups to the client (P3-05: no passage or version id in the payload beyond what the runner already
    gets);
  - Memory Lock / drill render the passage fold;
  - the landing samples stay set-free;
  - negative controls for each.
- **PASSAGE-GROUPS-P2B-LIVE** (dbtail, rolled back, security class):
  - the 4 functions accept a member of a published, current set;
  - they refuse a member of a superseded or unpublished passage version, and a time-sensitive one;
  - servable still refuses sets;
  - battles still draw none;
  - SECDEF count unchanged.

## 7. Mockup changes needed

The approved mockup (tab "P2 · Revise & practice") shows only:
- the vault card (built in P2a);
- a "Topic practice · Set of 5 · Start set" card;
- the text "the same rule in Memory Lock and the drill".

It has **no practice-session screen with a passage**. Proposed before the build, for your OK (rule 127):
1. A new tab **"P2b · Practice"**:
   - desktop ≥ 1280 px: passage column beside the practice question, with "Question 7 of 10 · Passage, question 2 of 5";
   - phone: passage above the question with "Go to question ↓", and the end card unchanged.
2. The "Start set" card replaced by the chooser as it is today (if you agree with §4.3 "no new button").
3. A small Memory Lock / drill card: one question + "Show the passage", like the vault card.

## 8. Risks

- **K-14 latent red** (§1.1): the highest. It is a security gate, and a red nightly freezes pushes until you lift it.
- **Live tests still refuse sets: yes.** `refusePassageSets` runs at create (`live-test-foundation.service.ts:88`),
  freeze (`:212`) and start (`live-test-runner.service.ts:60`), fails closed, and is pinned by PA-4. P2b does not touch it.
- **Free limits OFF:** no effect on sets (§3.3). If the switch goes ON later, sets are not treated differently.
- **Order of push vs migration:** the app must not serve set questions in practice before the widened answer check is
  live (§5).
- **Size:** practice session and Memory Lock session caps are 134,144 B each, the drill 137,728 B. `PassageBlock` adds
  about 1 KB to each. Measured at the build, with a named raise if over. Root CSS: reuse the P2a classes (0 B target).
- **Set questions whose topic is outside the session topic** (decision 4a): the end card's takeaways name those topics
  too. Accepted under (a), otherwise choose (b).
- **SH-0b pins** are shared with SECURITY-HARDENING 167. Changing 3 of its 6 pinned bodies needs the new pins in the same
  change, or that gate goes red.
- **Machine:** the build, screenshots and server checks are HEAVY-LOCK jobs, one build at a time.

## 9. Questions for the owner

1. **K-14 fix now** (gate only, security, named OK): approve the change in §1.1, pushed on its own "release" ahead of
   P2b?
2. **Stopgap for Memory Lock / "Drill"** (§1.2): ride along with the K-14 fix, or wait for P2b?
3. **Servable:** keep `fn_qf_version_is_servable` unchanged and widen only the 4 functions (§3.2, recommended), instead
   of lifting servable as the P2 report planned?
4. **Topic of a set in practice:** (a) any question in the topic, whole set served (recommended), or (b) all questions in
   the topic?
5. **Diagnostic:** no sets (recommended)?
6. **Chooser:** no "Start set" button; sets mix into 5/10/20 sessions (recommended)?
7. **Language toggle:** none on set questions in P2b (recommended)?
8. **Memory Lock / drill:** one question + its passage folded, no other set questions pulled in (recommended)?
9. **Mockup:** I add the "P2b · Practice" tab (§7) for your OK before the build?

## 10. Owner answers (29 Dec 2026)

1. **K-14 fix:** approved (#175). QBKEY1 K-14 accepts the same rule as the 192 mock guard (servable, or a member of a
   whole, published, current set), with a negative control. Nothing else in that gate. Its own small release ahead of P2b
   (before DAILY-STUDY-PLAN if that has not pushed yet).
2. **Stopgap:** yes, in the same release. Set questions are left out of Memory Lock due counts and sessions, and the
   vault shows no "Drill" for them (the passage stays readable). Tests with negative controls.
3. **Servable:** keep `fn_qf_version_is_servable` unchanged; widen only the 4 functions (§3.2).
4. **Topic of a set in practice (one line):** a set is offered in topic T when **any** of its questions is in T, and then
   the whole set is served in passage order (members of other topics included).
5. **Diagnostic:** no sets.
6. **Chooser:** no "Start set" button; sets mix into the 5/10/20 topic sessions.
7. **Language toggle:** none on set questions until P3.
8. **Memory Lock / drill:** one question with its passage folded; no other set questions pulled in.
9. **Mockup:** the architect adds the "P2b · Practice" tab.

**Order:** the P2b build waits for that mockup approval and a DB turn for its migration.

**Read-only counts (29 Dec 2026 05:41Z, CI idle, SAFE-NET, one read-only transaction, counts only):** 0 mocks hold a set
question (the database holds 0 mocks in total and 8 templates); 0 attempt answers on set questions; 0 vault / Memory Lock
rows on set questions (0 students; the vault holds 3 rows in total). The live bank holds 24 passages and 117 set question
versions. So K-14 is not red today; it would go red with the first mock built with a set.
