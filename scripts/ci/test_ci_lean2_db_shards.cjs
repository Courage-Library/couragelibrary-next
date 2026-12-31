#!/usr/bin/env node
/**
 * CI-LEAN-2-DB-SHARDS (owner, 2026-12-10; BACKLOG DB-SHARD-TIME-CAP) — offline gate for the layout of the live db object
 * group's shards in .github/workflows/ci-gates.yml. Reads the workflow and scripts/ci/live-gate-caps.json only.
 *
 * Why two SEQUENTIAL shards (db, then dbtail) and not two parallel ones: the conflict map below links 32 of the 36 gates
 * of the old db list into ONE conflict-connected component (~53.6 min of pinned gate time). Every gate of a component must
 * sit in shards that never run at the same time, so no split into two PARALLEL shards of <= 35 min exists without running
 * conflicting gates side by side. The list is cut in two halves that run one after the other (dbtail's job needs the
 * whole live-gates job), each <= 35 min, the order unchanged. D-8 records the component size every run.
 *
 *   D-1 coverage: every gate of the old db list sits in exactly one of the db-group shards (db, dbtail); none dropped,
 *       none duplicated, no stranger; each shard starts with QA-SESSION-PROBE
 *   D-2 order: running db then dbtail replays the old list in exactly its old order (the strongest form of every order
 *       rule); FEEDBACK-1-LIVE (live-serial) still waits for every live-gates job, dbtail included
 *   D-3 conflicts: two shards that can run at the same time (same matrix job, or jobs with no `needs` path between them)
 *       never hold gates of the same object group (CONFLICT_MAP); every db-list gate is mapped (or listed read-only)
 *   D-4 budget: each db-group shard's summed pinned time (MEASURED) <= 35 min; expected job time (gates + set-up) leaves
 *       >= 15 % headroom under its timeout; every timeout <= 52; the per-gate caps are unchanged (CAPS_PINNED)
 *   D-5 sequential: each shard is ONE with-server list (no background `&`, no `wait`, no xargs -P / parallel); the dbtail
 *       job has one matrix entry and needs live-gates (so it starts after shard db has finished)
 *   D-6 per-shard set-up: BUILD, NET-PROBE, DB-SESSIONS-PRE before the gates; DB-SESSIONS-POST and the log scan always
 *   D-7 negative controls: a gate dropped / duplicated, two conflicting gates in parallel shards (dbtail made parallel;
 *       a db gate moved into dbfree), a shard over budget, an order constraint broken, a shard run in parallel inside,
 *       a missing set-up / orphan-session step, a timeout above 52, live-serial not waiting for dbtail → each FAILS
 *   D-8 (info) the largest conflict-connected component and its pinned time (why the shards are sequential)
 * Run: node scripts/ci/test_ci_lean2_db_shards.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const WF = read('.github/workflows/ci-gates.yml');
const CAPS = JSON.parse(read('scripts/ci/live-gate-caps.json')).gates;

// The old db list (main d8d07a06, one shard), in its run order. The new layout must replay exactly this order.
// QA-STUDENT-SHARED (owner 2026-12-13): LESSON-PERF-B3-LIVE joined from dbfree (it writes QA-student lesson progress;
// group PROGRESS-QA), before CA5-COURSES-LIVE.
const OLD_DB_ORDER = ['QA-SESSION-PROBE', 'RLS', 'GAP2-4A', 'READERS', 'SYLIMPORT1', 'SYLIMPORT1-SCOPE-CONTROLS', 'CA1-TAXONOMY-LIVE',
  'CA2-INTAKE-LIVE', 'CA4-LESSONS-LIVE', 'LESSON-PROMPT-2-LIVE', 'EXAM-NOTE-PROMPT-1-LIVE', 'LESSON-PERF-B3-LIVE', 'CA5-COURSES-LIVE', 'CA7-LIVE',
  'LAUNCH-MODE-1-LIVE', 'INTAKE-ASSIST-1-LIVE', 'PUBLISH-IMPACT-LIVE', 'PUBLISH-CONFIRM-LIVE', 'EXAM-LOGO-1-LIVE', 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE', 'TOPIC-MASTERY-197-LIVE',
  'EXAM-CATEGORIES-LIVE', 'COURSE-UX-1-LIVE', 'SYLLABUS-MAP-B1-LIVE', 'SYLLABUS-MAP-B2-LIVE', 'SYLLABUS-MAP-B3-READER-LIVE',
  'SINGLE-SOURCE-LIVE', 'EXAM-INTAKE-E1-LIVE', 'EXAM-INTAKE-E2-LIVE', 'TEST-CONTENT-155-LIVE', 'ADMIN-QA-EXCLUDE-LIVE',
  'PATTERN-INTAKE-P1-LIVE', 'MOCK-SAFETY-LIVE', 'SECTION-CHOICE-GROUP-LIVE', 'SYLLABUS-ALIAS-GUARD-LIVE', 'MOCK-MEDIUM-LIVE',
  'QUESTION-SUBTOPIC-MAP-LIVE', 'PASSAGE-GROUPS-P1-LIVE', 'PASSAGE-GROUPS-P2A-LIVE', 'PASSAGE-GROUPS-P2B-LIVE', 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE', 'SEC-HARDEN-167-LIVE', 'MOCK-RULES2A-LIVE', 'CA75-LIVE', 'CA84-LIVE', 'LOGO-UX1-E2E'];
// MOCK-RULES 2a (migration 193, owner go 2026-12-27): MOCK-RULES2A-LIVE joined dbtail after SEC-HARDEN-167-LIVE (it writes a
// QA-exam template / mock and the QA student's attempts: group PATTERN-QA; C-19 keeps it out of dbfree).
// CA-8.1 (migration 195, owner OK 30 Dec 2026, #175): CA75-LIVE joined dbtail right after MOCK-RULES2A-LIVE (it writes QA
// Current Affairs DRAFTs + run-log rows in ONE rolled-back transaction: group CA-ARTICLES with CA2-INTAKE-LIVE).
// CA-8.4 E-7 (migration 196, owner named OK 31 Dec 2026): CA84-LIVE joined dbtail right after CA75-LIVE (ONE rolled-back
// transaction: one published question's time_sensitive / stale_after inside savepoints + the CA quiz template / a draft mock:
// group CA-QUIZ).
// TOPIC-MASTERY-1 (migration 197, owner 31 Dec 2026): TOPIC-MASTERY-197-LIVE joined shard db after TAXONOMY-MERGE-QA-
// FIXTURE-GUARD-LIVE, before EXAM-CATEGORIES-LIVE (the shard's last line, an anchor of other gates' negative controls)
// (dbtail has 71 s left under 35 min, db ~2 min; db then dbtail still replays this order) (ONE rolled-back
// transaction: QA_FIXTURE topics under the QA bank subject, QA questions, QA node lessons, one QA fixture mock on the QA exam
// with its own cycle 2073; groups TAX-SUBJECT, QUESTIONS-QA, LESSON-QA, PATTERN-QA).
const DB_GROUP_SHARDS = ['db', 'dbtail'];
const PROBE = 'QA-SESSION-PROBE';

// Pinned seconds per gate: the larger of the two db-shard jobs that hit the cap — dispatch 48254829448 (job
// 148163655989, its "PASS  NN s" summary) and dispatch 48337563627 (job 148469099987, from the gate start times).
// QUESTION-SUBTOPIC-MAP-LIVE: still running after 84 s when 148469099987 was cancelled → its cap (240) is pinned;
// TAXONOMY-MERGE-FK-CLASSIFIED-LIVE: never measured in CI (joined 2026-12-09) → its cap (180) is pinned.
// SEC-HARDEN-167-LIVE: never measured in CI (joined 2026-12-10, migration 167) → its cap (240) is pinned.
// PASSAGE-GROUPS-P1-LIVE (migration 190, dbtail after QUESTION-SUBTOPIC-MAP-LIVE): re-pinned from dispatch 51990382704
// (26 Dec 2026, the first after 190): 44 s measured, cap 120 (2.5 x 44 = 110, min 120). Was a 60 s estimate with cap 180.
// PASSAGE-GROUPS-P2A-LIVE (migration 192, dbtail after PASSAGE-GROUPS-P1-LIVE): never measured in CI → a 60 s ESTIMATE with
// cap 180 (as P1 started); re-pin from the first dispatch after 192.
// PASSAGE-GROUPS-P2B-LIVE (migration 194, dbtail after PASSAGE-GROUPS-P2A-LIVE): never measured in CI → a 60 s ESTIMATE with
// cap 180; re-pin from the first dispatch after 194.
// DBTAIL-HEADROOM (MOCK-RULES 2a, 27 Dec 2026): the three dbtail gates above that were pinned at their caps are re-pinned
// from CI — the largest "PASS  NN s" of the three green dispatches 51924219083 / 51966411936 / 51990382704 (shard dbtail):
// QUESTION-SUBTOPIC-MAP-LIVE 96 s (96 / 84 / 73), TAXONOMY-MERGE-FK-CLASSIFIED-LIVE 15 s (15 / 15 / 12), SEC-HARDEN-167-LIVE
// 145 s (145 / 137 / 109). dbtail 34.3 -> 27.5 min pinned before PASSAGE-GROUPS-P2A-LIVE (60 s) joined, 28.5 min with it (the whole dbtail job took 20.5-24.3 min of 45 in those runs).
// The caps (CAPS_PINNED), the 35 min budget and the 45 min timeout are unchanged.
// TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE: never measured in CI (joined 2026-12-10, migration 168; db shard, before
// EXAM-CATEGORIES-LIVE — dbtail has no room under 35 min) → its cap (240) is pinned.
const MEASURED = {
  'QA-SESSION-PROBE': 4, RLS: 183, 'GAP2-4A': 282, READERS: 43, SYLIMPORT1: 88, 'SYLIMPORT1-SCOPE-CONTROLS': 16,
  'CA1-TAXONOMY-LIVE': 199, 'CA2-INTAKE-LIVE': 107, 'CA4-LESSONS-LIVE': 141, 'LESSON-PROMPT-2-LIVE': 29,
  'EXAM-NOTE-PROMPT-1-LIVE': 20, 'CA5-COURSES-LIVE': 76, 'CA7-LIVE': 84, 'LAUNCH-MODE-1-LIVE': 39, 'INTAKE-ASSIST-1-LIVE': 112,
  'PUBLISH-IMPACT-LIVE': 27, 'PUBLISH-CONFIRM-LIVE': 158, 'EXAM-LOGO-1-LIVE': 57, 'EXAM-CATEGORIES-LIVE': 38,
  'COURSE-UX-1-LIVE': 97, 'SYLLABUS-MAP-B1-LIVE': 63, 'SYLLABUS-MAP-B2-LIVE': 92, 'SYLLABUS-MAP-B3-READER-LIVE': 143,
  'SINGLE-SOURCE-LIVE': 55, 'EXAM-INTAKE-E1-LIVE': 220, 'EXAM-INTAKE-E2-LIVE': 56, 'TEST-CONTENT-155-LIVE': 47,
  'ADMIN-QA-EXCLUDE-LIVE': 11, 'PATTERN-INTAKE-P1-LIVE': 106, 'MOCK-SAFETY-LIVE': 56, 'SECTION-CHOICE-GROUP-LIVE': 85,
  'SYLLABUS-ALIAS-GUARD-LIVE': 46, 'MOCK-MEDIUM-LIVE': 161, 'QUESTION-SUBTOPIC-MAP-LIVE': 96,
  'PASSAGE-GROUPS-P1-LIVE': 44, 'PASSAGE-GROUPS-P2A-LIVE': 60, 'PASSAGE-GROUPS-P2B-LIVE': 60, 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE': 15, 'SEC-HARDEN-167-LIVE': 145, 'LOGO-UX1-E2E': 79,
  'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE': 240,
  // QA-STUDENT-SHARED: measured in dbfree — 30 s (dispatch 49100136062), 34 s (dispatch 49088011771); the larger is pinned
  'LESSON-PERF-B3-LIVE': 34,
  // MOCK-RULES 2a: never measured in CI (joined 2026-12-27, migration 193) — 4 s on a local copy; 30 s estimate pinned.
  // Its --pre run (193 applied inside the rolled-back transaction, laptop on a hotspot) took 179 s of its 180 s cap; CI runs
  // it after the apply (no --pre). The first dispatch after 193 reports the real time and re-pins this value.
  // MR2A-CAP-360 (owner 28 Dec 2026, #175): dispatch 52361271449 (the first after 193) stopped it at its 180 s cap after 10 of
  // 13 checks, 0 FAIL lines — real CI time > 180 s, unmeasured → cap 180 -> 360 and its cap is pinned (dbtail 29.0 -> 34.5
  // of 35 min). Its DIAG MR2A-TIME lines (step id + seconds) give the step times; re-pin from the first green run.
  // MR2A-CAP-FINAL (owner 29 Dec 2026, #175): dispatch 52433021620 (c0ab0885, green) measured 228 s (13/13) → pinned 228,
  // cap 345 (~1.5 x 228); dbtail 34.5 -> 32.3 of 35 min.
  'MOCK-RULES2A-LIVE': 228,
  // CA75-LIVE (migration 195, dbtail after MOCK-RULES2A-LIVE): never measured in CI → a 60 s ESTIMATE with cap 180 (as
  // PASSAGE-GROUPS-P2B-LIVE started); its --local run takes a few seconds. Re-pin from the first dispatch after 195.
  'CA75-LIVE': 60,
  // CA84-LIVE (migration 196, dbtail after CA75-LIVE): never measured in CI → a 60 s ESTIMATE with cap 180 (as CA75-LIVE
  // started); re-pin from the first dispatch after 196.
  'CA84-LIVE': 60,
  // TOPIC-MASTERY-197-LIVE (migration 197, db, before EXAM-CATEGORIES-LIVE): never measured in CI → a 90 s ESTIMATE with cap 240 (~370 round
  // trips in its default mode; its --local run takes ~10 s). Re-pin from the first dispatch after 197.
  'TOPIC-MASTERY-197-LIVE': 90,
};
// set-up before the first gate (checkout, install, build, server start: 128 s in job 148469099987) + teardown, rounded up
const JOB_OVERHEAD_S = 150;
const SHARD_BUDGET_S = 35 * 60;
const MAX_TIMEOUT_MIN = 52;
const HEADROOM = 0.15;
// live-gate-caps.json must stay as it is for these gates (owner: the caps stay the same)
// QS-MFASESSIONGONE-400 (owner OK 27 Dec 2026): QA-SESSION-PROBE 120 → 180 s — 6 sign-in rounds per account, each new round
// after a random 2–12 s; worst case both accounts lose 4 rounds ≈ 136 s, above the old 120 s cap
const CAPS_PINNED = {
  'QA-SESSION-PROBE': 180, RLS: 480, 'GAP2-4A': 750, READERS: 270, SYLIMPORT1: 210, 'SYLIMPORT1-SCOPE-CONTROLS': 120,
  'CA1-TAXONOMY-LIVE': 480, 'CA2-INTAKE-LIVE': 420, 'CA4-LESSONS-LIVE': 510, 'LESSON-PROMPT-2-LIVE': 120,
  'EXAM-NOTE-PROMPT-1-LIVE': 180, 'CA5-COURSES-LIVE': 360, 'CA7-LIVE': 300, 'LAUNCH-MODE-1-LIVE': 240,
  'INTAKE-ASSIST-1-LIVE': 450, 'PUBLISH-IMPACT-LIVE': 180, 'PUBLISH-CONFIRM-LIVE': 450, 'EXAM-LOGO-1-LIVE': 300,
  'EXAM-CATEGORIES-LIVE': 240, 'COURSE-UX-1-LIVE': 300, 'SYLLABUS-MAP-B1-LIVE': 240, 'SYLLABUS-MAP-B2-LIVE': 210,
  'SYLLABUS-MAP-B3-READER-LIVE': 240, 'SINGLE-SOURCE-LIVE': 240, 'EXAM-INTAKE-E1-LIVE': 240, 'EXAM-INTAKE-E2-LIVE': 240,
  'TEST-CONTENT-155-LIVE': 240, 'ADMIN-QA-EXCLUDE-LIVE': 180, 'PATTERN-INTAKE-P1-LIVE': 240, 'MOCK-SAFETY-LIVE': 240,
  'SECTION-CHOICE-GROUP-LIVE': 240, 'SYLLABUS-ALIAS-GUARD-LIVE': 180, 'MOCK-MEDIUM-LIVE': 240,
  'QUESTION-SUBTOPIC-MAP-LIVE': 240, 'PASSAGE-GROUPS-P1-LIVE': 120, 'PASSAGE-GROUPS-P2A-LIVE': 180, 'PASSAGE-GROUPS-P2B-LIVE': 180, 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE': 180, 'SEC-HARDEN-167-LIVE': 240, 'LOGO-UX1-E2E': 240,
  'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE': 240,
  'LESSON-PERF-B3-LIVE': 240,
  'MOCK-RULES2A-LIVE': 345,
  'CA75-LIVE': 180,
  'CA84-LIVE': 180,
  'TOPIC-MASTERY-197-LIVE': 240,
};

// The conflict map: object groups (what is written / locked, inside each gate's ONE rolled-back transaction with
// lock_timeout 3 s unless noted) → the db-list gates that write / lock them. Two gates of one group in shards that run at
// the same time would block each other for longer than 3 s (55P03) or see each other's committed rows. Derived from the
// gate scripts (2026-12-10); docs/ops/CI_SPEED_1.md "CI-LEAN-2" has the per-gate table.
const CONFLICT_MAP = {
  'SYL-QA-EXAM': {
    objects: 'advisory exam_syllabus:<qa-syllabus-test> (fn_syllabus_create_draft / publish / import_draft / intake_import / map_import / exam_intake_import), the one-PUBLISHED-per-exam index, exam_syllabus_versions / exam_syllabus_canonical_mappings rows of the QA exam',
    // LIVE-REAL-ROW-WRITES (2026-12-10): SINGLE-SOURCE-LIVE S-2 / S-3 / S-4 now open their DRAFTs on the QA exam (was SSC CGL)
    gates: ['RLS', 'GAP2-4A', 'READERS', 'SYLIMPORT1', 'CA1-TAXONOMY-LIVE', 'CA2-INTAKE-LIVE', 'CA4-LESSONS-LIVE', 'INTAKE-ASSIST-1-LIVE', 'PUBLISH-CONFIRM-LIVE', 'SYLLABUS-MAP-B1-LIVE', 'SYLLABUS-MAP-B2-LIVE', 'SINGLE-SOURCE-LIVE', 'EXAM-INTAKE-E1-LIVE', 'TEST-CONTENT-155-LIVE'],
  },
  'ESN-TABLE': {
    objects: 'exam_syllabus_nodes (any exam): SYLIMPORT1 I-9 runs CREATE TRIGGER on it (SHARE ROW EXCLUSIVE) — every insert into the table waits',
    gates: ['SYLIMPORT1', 'RLS', 'GAP2-4A', 'READERS', 'CA1-TAXONOMY-LIVE', 'CA2-INTAKE-LIVE', 'CA4-LESSONS-LIVE', 'INTAKE-ASSIST-1-LIVE', 'PUBLISH-CONFIRM-LIVE', 'SYLLABUS-MAP-B1-LIVE', 'SYLLABUS-MAP-B2-LIVE', 'SINGLE-SOURCE-LIVE', 'EXAM-INTAKE-E1-LIVE', 'TEST-CONTENT-155-LIVE'],
  },
  'TAX-ROOT': {
    objects: 'advisory taxonomy-scope:root — a root SUBJECT inserted into canonical_taxonomy_nodes (trg_guard_master_tree → fn_taxonomy_lock_scope(NULL)), held to the end of the transaction',
    // LIVE-REAL-ROW-WRITES (2026-12-10): LESSON-PROMPT-2-LIVE C-1 now inserts its own QA_FIXTURE SUBJECT (was: the first real one)
    gates: ['SYLIMPORT1-SCOPE-CONTROLS', 'CA1-TAXONOMY-LIVE', 'CA2-INTAKE-LIVE', 'LESSON-PROMPT-2-LIVE', 'INTAKE-ASSIST-1-LIVE', 'SINGLE-SOURCE-LIVE', 'EXAM-INTAKE-E1-LIVE', 'TEST-CONTENT-155-LIVE', 'SYLLABUS-ALIAS-GUARD-LIVE', 'PATTERN-INTAKE-P1-LIVE'],
  },
  'TAX-SUBJECT': {
    objects: 'advisory taxonomy-scope:<existing subject> — TOPIC rows inserted under a real / QA subject (the QA lesson topic\'s subject via _qa-course qaTopic, the run-fixture parent, the first subjects by name / display order) + fn_taxonomy_merge_nodes',
    // SEC-HARDEN-167-LIVE: its QA_FIXTURE topic T under the first non-internal subject (qaTopic)
    // TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE: its topics A / B / F under the first non-internal subject (qaTopic) + fn_taxonomy_merge_nodes
    // TOPIC-MASTERY-197-LIVE: its 20 QA_FIXTURE topics (+ 2 subtopics) under the QA bank topic's subject (qaTopic)
    gates: ['GAP2-4A', 'READERS', 'SYLIMPORT1', 'CA4-LESSONS-LIVE', 'CA7-LIVE', 'QUESTION-SUBTOPIC-MAP-LIVE', 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE', 'SEC-HARDEN-167-LIVE', 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE', 'TOPIC-MASTERY-197-LIVE'],
  },
  'LESSON-QA': {
    objects: 'the QA lesson qa-number-system-concept-lesson and QA node lessons (advisory node_lesson:<node>; learning_documents / document_versions), prompt_templates type LESSON (advisory prompt_template:LESSON, version key)',
    // TOPIC-MASTERY-197-LIVE: QA node lessons on its own fixture topics / subtopics (publishNodeLessons; advisory node_lesson:<node>)
    gates: ['GAP2-4A', 'READERS', 'CA4-LESSONS-LIVE', 'LESSON-PROMPT-2-LIVE', 'CA5-COURSES-LIVE', 'CA7-LIVE', 'TEST-CONTENT-155-LIVE', 'TOPIC-MASTERY-197-LIVE'],
  },
  'LAUNCH-QA': {
    objects: 'exam_course_launches of the QA exam (advisory exam_course_launch:<qa exam>)',
    gates: ['CA7-LIVE', 'LAUNCH-MODE-1-LIVE'],
  },
  'PROGRESS-QA': {
    objects: 'user_lesson_progress / lesson_reading_sessions / lesson_quick_check_attempts of the QA student (key user_id + document_id)',
    // QA-STUDENT-SHARED (2026-12-13): LESSON-PERF-B3-LIVE L-2 opens the QA lesson signed in as the QA student → READING row
    gates: ['CA5-COURSES-LIVE', 'PUBLISH-IMPACT-LIVE', 'PUBLISH-CONFIRM-LIVE', 'COURSE-UX-1-LIVE', 'LESSON-PERF-B3-LIVE'],
  },
  'PATTERN-QA': {
    objects: 'exam_cycles / exam_patterns / pattern_sections / exam_selection_stages / mock_templates / mock_tests of the QA exam',
    // SEC-HARDEN-167-LIVE: a QA fixture template / mock on the QA exam (qaFixtureMock, cycle year 2054)
    // PASSAGE-GROUPS-P2A-LIVE: its own cycle 2072 → pattern (max-sets setting changed) → template → mocks on the QA exam, rolled back
    // MOCK-RULES2A-LIVE: a QA template / mock on the QA exam (cycle year 2055, _qa-mock) + the QA student's attempts on it, and the
    // access_settings row (free_limits_enabled set both ways, rolled back; no other db-list gate writes that row — PAY1-B2A's
    // write there is a refused role probe in dbfree, LESSON-PERF-B3-LIVE only reads it)
    // TOPIC-MASTERY-197-LIVE: one QA fixture mock on the QA exam (qaFixtureMock, cycle year 2073), published inside the transaction, + stub
    // students' attempts on it
    gates: ['PATTERN-INTAKE-P1-LIVE', 'SYLLABUS-MAP-B1-LIVE', 'MOCK-SAFETY-LIVE', 'SECTION-CHOICE-GROUP-LIVE', 'MOCK-MEDIUM-LIVE', 'SEC-HARDEN-167-LIVE', 'PASSAGE-GROUPS-P2A-LIVE', 'MOCK-RULES2A-LIVE', 'TOPIC-MASTERY-197-LIVE'],
  },
  'EXAM-ROW': {
    objects: 'the exams row of qa-syllabus-test (logo override via _qa-course, the e2e logo override COMMITTED by LOGO-UX1-E2E) + conducting_orgs fixture bodies (committed by LOGO-UX1-E2E; EXAM-LOGO-1 hashes every exam and counts fixture bodies)',
    gates: ['GAP2-4A', 'READERS', 'EXAM-CATEGORIES-LIVE', 'EXAM-LOGO-1-LIVE', 'LOGO-UX1-E2E'],
  },
  'QUESTIONS-QA': {
    objects: 'questions / question versions on the QA exam and QA topics, and QA_FIXTURE-topic questions on SSC CGL (MOCK-SAFETY; GAP2-4A / READERS negative controls) (fn_import_question_drafts, fn_publish_question_version, fn_transition_question_version)',
    // SEC-HARDEN-167-LIVE: QA questions on the QA exam / the 166 bank topic / its topic T, and on its own active copy of the QA exam
    // TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE: one QA question on its topic A and one on its fixture topic F (the QA exam)
    // PASSAGE-GROUPS-P1-LIVE: passage sets (passages / passage_versions + their question versions) on the QA exam and the 166
    // bank topic (fn_import_passage_set / fn_transition_passage_set / fn_publish_passage_set / fn_save_passage_set), rolled back
    // PASSAGE-GROUPS-P2A-LIVE: passage sets + single questions on the QA exam and the 166 bank topic (created_at moved to 1990 /
    // 2099 on its OWN rows only), rolled back
    // PASSAGE-GROUPS-P2B-LIVE: an ACTIVE copy of the QA exam (as SEC-HARDEN-167-LIVE), a QA topic, passage sets + one single,
    // synthetic students' practice answers / vault rows / a drill, rolled back
    // TOPIC-MASTERY-197-LIVE: 272 QA questions on its fixture topics (publishQaQuestions), synthetic students' practice answers / attempt
    // answers / vault rows / errata reports on them, rolled back
    gates: ['GAP2-4A', 'READERS', 'CA1-TAXONOMY-LIVE', 'MOCK-SAFETY-LIVE', 'MOCK-MEDIUM-LIVE', 'QUESTION-SUBTOPIC-MAP-LIVE', 'PASSAGE-GROUPS-P1-LIVE', 'PASSAGE-GROUPS-P2A-LIVE', 'PASSAGE-GROUPS-P2B-LIVE', 'SEC-HARDEN-167-LIVE', 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE', 'TOPIC-MASTERY-197-LIVE'],
  },
  'QA-USERS': {
    objects: 'user_profiles / auth.users rows of the QA users',
    gates: ['RLS', 'ADMIN-QA-EXCLUDE-LIVE'],
  },
  'CA-ARTICLES': {
    objects: 'current_affairs_articles / versions / sources / mappings (QA DRAFTs, unique slug + checksum) and ca_sync_runs (the one-RUNNING index) / ca_sync_items (the item key)',
    gates: ['CA2-INTAKE-LIVE', 'CA75-LIVE'],
  },
  'CA-QUIZ': {
    objects: 'one published question (time_sensitive / stale_after, inside savepoints undone at once) + the ca-daily-quiz-template and a draft CA quiz mock (mock_tests / mock_sections / mock_questions), all rolled back',
    gates: ['CA84-LIVE'],
  },
  'PROMPT-EXAM_NOTE': {
    objects: 'prompt_templates type EXAM_NOTE (advisory prompt_template:EXAM_NOTE, version key)',
    gates: ['EXAM-NOTE-PROMPT-1-LIVE'],
  },
};
// gates that write nothing (no transaction, or read only) — no object group
const READ_ONLY = {
  'QA-SESSION-PROBE': 'mints / reads the QA sessions only (runs first in every shard)',
  'SYLLABUS-MAP-B3-READER-LIVE': 'READ ONLY: service-role selects of the master outlines (no write, no transaction)',
  'EXAM-INTAKE-E2-LIVE': 'READ ONLY: catalog checks + the published CGL read model / course outline (no write)',
};

// ------------------------------------------------------------------ workflow parsing (regex, like C-15 / C-19)
function jobsOf(w) {
  const at = w.indexOf('\njobs:\n');
  const body = w.slice(at + 7);
  const out = {};
  const re = /^ {2}([a-z][\w-]*):\n/gm;
  const marks = [...body.matchAll(re)].map((m) => ({ id: m[1], at: m.index }));
  marks.forEach((m, i) => { out[m.id] = body.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : body.length); });
  return out;
}
const needsOf = (block) => {
  const m = block.match(/^ {4}needs: (\[[^\]]*\]|[\w-]+)$/m);
  if (!m) return [];
  return m[1].replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
};
const shardsOfJob = (block) => [...block.matchAll(/- shard: ([a-z]+)\n\s+timeout: (\d+)/g)].map((m) => ({ shard: m[1], timeout: Number(m[2]) }));
function shardStep(block, shard) {
  const m = block.match(new RegExp(`- name: [^\\n]*\\n {8}if: matrix\\.shard == '${shard}'\\n([\\s\\S]*?)(?=\\n {6}(?:- |# )|$)`));
  return m ? m[1] : null;
}
const gateIds = (step) => [...(step || '').matchAll(/"\$Q ([A-Z0-9-]+)(?: --keep-log \S+)? -- /g)].map((m) => m[1]);

/** All live shards with their job, timeout, gates and step text. */
function layout(w) {
  const jobs = jobsOf(w);
  const shards = {};
  for (const [job, block] of Object.entries(jobs)) {
    for (const s of shardsOfJob(block)) {
      const step = shardStep(block, s.shard);
      shards[s.shard] = { job, timeout: s.timeout, step, gates: gateIds(step), block };
    }
  }
  return { jobs, shards };
}
function reaches(jobs, from, to, seen = new Set()) {
  // true when job `from` (transitively) needs job `to`
  for (const n of needsOf(jobs[from] || '')) {
    if (n === to) return true;
    if (!seen.has(n)) { seen.add(n); if (reaches(jobs, n, to, seen)) return true; }
  }
  return false;
}
const concurrent = (L, a, b) => {
  const ja = L.shards[a].job;
  const jb = L.shards[b].job;
  if (ja === jb) return true;
  return !reaches(L.jobs, ja, jb) && !reaches(L.jobs, jb, ja);
};
const groupsOf = (id) => Object.entries(CONFLICT_MAP).filter(([, g]) => g.gates.includes(id)).map(([k]) => k);

// ------------------------------------------------------------------ checks (each returns a list of problems)
function coverage(L) {
  const p = [];
  for (const s of DB_GROUP_SHARDS) {
    if (!L.shards[s]) { p.push(`shard ${s} missing`); continue; }
    if (L.shards[s].gates[0] !== PROBE) p.push(`shard ${s} does not start with ${PROBE}`);
  }
  const all = DB_GROUP_SHARDS.flatMap((s) => (L.shards[s] ? L.shards[s].gates : [])).filter((g) => g !== PROBE);
  const want = OLD_DB_ORDER.filter((g) => g !== PROBE);
  const missing = want.filter((g) => !all.includes(g));
  const dup = all.filter((g, i) => all.indexOf(g) !== i);
  const extra = all.filter((g) => !want.includes(g));
  if (missing.length) p.push(`dropped: ${missing.join(', ')}`);
  if (dup.length) p.push(`duplicated: ${[...new Set(dup)].join(', ')}`);
  if (extra.length) p.push(`not in the old db list: ${extra.join(', ')}`);
  // and none of them anywhere else in the live shards
  for (const [s, v] of Object.entries(L.shards)) if (!DB_GROUP_SHARDS.includes(s)) for (const g of v.gates) if (want.includes(g)) p.push(`${g} also in shard ${s}`);
  return p;
}
function order(L) {
  const p = [];
  const [a, b] = DB_GROUP_SHARDS.map((s) => L.shards[s]);
  if (!a || !b) return ['a db-group shard is missing'];
  if (!reaches(L.jobs, b.job, a.job)) p.push(`shard dbtail (${b.job}) does not run after shard db (${a.job}) — the old order is not replayed`);
  const run = [...a.gates, ...b.gates.filter((g) => g !== PROBE)];
  const want = OLD_DB_ORDER;
  if (JSON.stringify(run) !== JSON.stringify(want)) {
    const i = run.findIndex((g, k) => g !== want[k]);
    p.push(`run order differs from the old db list at position ${i} (${run[i]} instead of ${want[i]})`);
  }
  const serial = needsOf(L.jobs['live-serial'] || '');
  for (const j of new Set(Object.values(L.shards).map((x) => x.job))) if (!serial.includes(j)) p.push(`live-serial (FEEDBACK-1-LIVE) does not wait for ${j}`);
  return p;
}
function conflicts(L) {
  const p = [];
  const mapped = new Set([...Object.values(CONFLICT_MAP).flatMap((g) => g.gates), ...Object.keys(READ_ONLY)]);
  const unmapped = OLD_DB_ORDER.filter((g) => !mapped.has(g));
  if (unmapped.length) p.push(`not in the conflict map: ${unmapped.join(', ')}`);
  const names = Object.keys(L.shards);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const [a, b] = [names[i], names[j]];
      if (!concurrent(L, a, b)) continue;
      for (const [grp, g] of Object.entries(CONFLICT_MAP)) {
        const inA = L.shards[a].gates.filter((x) => g.gates.includes(x));
        const inB = L.shards[b].gates.filter((x) => g.gates.includes(x));
        if (inA.length && inB.length) p.push(`${grp}: ${inA[0]} (${a}) and ${inB[0]} (${b}) can run at the same time`);
      }
    }
  }
  return p;
}
function budget(L) {
  const p = [];
  for (const id of OLD_DB_ORDER) {
    if (!(MEASURED[id] > 0)) p.push(`${id}: no pinned time`);
    if (!CAPS[id] || CAPS[id].cap !== CAPS_PINNED[id]) p.push(`${id}: cap changed (${CAPS[id] && CAPS[id].cap} ≠ ${CAPS_PINNED[id]})`);
    else if (MEASURED[id] > CAPS[id].cap) p.push(`${id}: pinned time ${MEASURED[id]} s above its cap`);
  }
  for (const [s, v] of Object.entries(L.shards)) if (v.timeout > MAX_TIMEOUT_MIN) p.push(`shard ${s}: timeout ${v.timeout} > ${MAX_TIMEOUT_MIN}`);
  for (const s of DB_GROUP_SHARDS) {
    const v = L.shards[s];
    if (!v) continue;
    const sum = v.gates.reduce((t, g) => t + (MEASURED[g] || 0), 0);
    if (sum > SHARD_BUDGET_S) p.push(`shard ${s}: ${(sum / 60).toFixed(1)} min of gates > 35 min`);
    const job = (sum + JOB_OVERHEAD_S) / 60;
    if (job > v.timeout * (1 - HEADROOM)) p.push(`shard ${s}: expected job ${job.toFixed(1)} min leaves < 15 % headroom under ${v.timeout} min`);
  }
  return p;
}
function sequential(L) {
  const p = [];
  for (const s of DB_GROUP_SHARDS) {
    const v = L.shards[s];
    if (!v || !v.step) { p.push(`shard ${s}: no gate step`); continue; }
    const ws = (v.step.match(/node scripts\/live\/with-server\.cjs/g) || []).length;
    if (ws !== 1) p.push(`shard ${s}: ${ws} with-server lists (must be exactly one)`);
    if (/(^|[^&])&\s*(\\?\n|$)|\bwait\b\s*(\n|$)|xargs -P|\bparallel\b/m.test(v.step.replace(/&&/g, ''))) p.push(`shard ${s}: gates started in the background / in parallel`);
  }
  const tail = L.shards.dbtail;
  if (tail) {
    if (shardsOfJob(L.jobs[tail.job]).length !== 1) p.push(`${tail.job}: more than one matrix entry (they would run in parallel)`);
    if (!needsOf(L.jobs[tail.job]).includes(L.shards.db ? L.shards.db.job : 'live-gates')) p.push(`${tail.job} does not need the db shard's job`);
  }
  return p;
}
function setup(L) {
  const p = [];
  for (const s of DB_GROUP_SHARDS) {
    const v = L.shards[s];
    if (!v) continue;
    const b = v.block;
    const at = (re) => b.search(re);
    const gate = b.indexOf(`if: matrix.shard == '${s}'`);
    for (const [n, re] of [['BUILD', /--id BUILD --timeout \d+ /], ['NET-PROBE', /--id NET-PROBE -- node scripts\/diag\/net-probe\.cjs/], ['DB-SESSIONS-PRE', /--id DB-SESSIONS-PRE -- node scripts\/ci\/db-sessions\.cjs --fail-on-own-open/]]) {
      const i = at(re);
      if (i < 0 || i > gate) p.push(`shard ${s}: ${n} missing or after the gates`);
    }
    if (!/- name: Orphan-session check \(always; never terminates\)\n {8}if: always\(\)\n {8}run: node scripts\/ci\/run-quiet\.cjs --id DB-SESSIONS-POST -- node scripts\/ci\/db-sessions\.cjs --fail-on-own-open\n/.test(b)) p.push(`shard ${s}: DB-SESSIONS-POST (always) missing`);
    if (!/- name: Log scan of the captured outputs \(always\)\n {8}if: always\(\)\n {8}run: node scripts\/ci\/log-scan\.cjs "\$RUNNER_TEMP\/ci-quiet"/.test(b)) p.push(`shard ${s}: log scan (always) missing`);
    if (!/environment: ci-live/.test(b) || !/QA_SESSION_CACHE_DIR: \$\{\{ runner\.temp \}\}\/qa-session/.test(v.step)) p.push(`shard ${s}: ci-live environment / QA session cache missing`);
    if (!/needs\.live-queue\.outputs\.skip != 'true'/.test(b)) p.push(`shard ${s}: not behind the live queue / nightly skip`);
  }
  return p;
}
const ALL = (w) => {
  const L = layout(w);
  return { L, coverage: coverage(L), order: order(L), conflicts: conflicts(L), budget: budget(L), sequential: sequential(L), setup: setup(L) };
};
const problems = (w) => { const r = ALL(w); return ['coverage', 'order', 'conflicts', 'budget', 'sequential', 'setup'].flatMap((k) => r[k].map((x) => `${k}: ${x}`)); };

// ------------------------------------------------------------------ run
let passed = 0;
let failed = 0;
function check(id, title, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${id} ${title}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${id} ${title} — ${e.message}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const R = ALL(WF);
const sumOf = (s) => R.L.shards[s] ? R.L.shards[s].gates.reduce((t, g) => t + (MEASURED[g] || 0), 0) : 0;

check('D-1', 'coverage: every old db gate exactly once across db + dbtail; each starts with the QA-session probe', () => {
  assert(R.coverage.length === 0, R.coverage.join('; '));
  return `db ${R.L.shards.db.gates.length - 1} + dbtail ${R.L.shards.dbtail.gates.length - 1} = ${OLD_DB_ORDER.length - 1} gates`;
});
check('D-2', 'order: db then dbtail replays the old db list exactly; live-serial waits for every live-gates job', () => {
  assert(R.order.length === 0, R.order.join('; '));
  return `${OLD_DB_ORDER.length} positions identical; ${R.L.shards.dbtail.job} needs ${needsOf(R.L.jobs[R.L.shards.dbtail.job]).join(', ')}`;
});
check('D-3', 'conflicts: no object group in two shards that can run at the same time; every db gate mapped', () => {
  assert(R.conflicts.length === 0, R.conflicts.join('; '));
  return `${Object.keys(CONFLICT_MAP).length} groups · ${Object.keys(R.L.shards).length} live shards checked pairwise`;
});
check('D-4', 'budget: each db-group shard ≤ 35 min pinned; ≥ 15 % headroom; timeouts ≤ 52; caps unchanged', () => {
  assert(R.budget.length === 0, R.budget.join('; '));
  return DB_GROUP_SHARDS.map((s) => `${s} ${(sumOf(s) / 60).toFixed(1)} min gates, ~${((sumOf(s) + JOB_OVERHEAD_S) / 60).toFixed(1)} min job of ${R.L.shards[s].timeout}`).join(' · ');
});
check('D-5', 'sequential: one with-server list per shard, nothing in the background; dbtail after the db job', () => {
  assert(R.sequential.length === 0, R.sequential.join('; '));
  return 'db, dbtail: 1 list each';
});
check('D-6', 'per-shard set-up: BUILD, NET-PROBE, DB-SESSIONS-PRE before; DB-SESSIONS-POST + log scan always', () => {
  assert(R.setup.length === 0, R.setup.join('; '));
  return 'db, dbtail';
});

check('D-7', 'negative controls: each broken layout FAILS', () => {
  const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`); return s.replace(a, b); };
  const L = (id, file) => `            "$Q ${id} -- node ${file}" \\\n`;
  const MM = L('MOCK-MEDIUM-LIVE', 'scripts/live/test_mock_medium_live.cjs');
  const AG = L('SYLLABUS-ALIAS-GUARD-LIVE', 'scripts/live/test_syllabus_alias_guard_live.cjs');
  const SY = '            "$Q SYLIMPORT1 -- node scripts/test_syl_import1.cjs --base=$B" \\\n';
  const SC = L('SYLIMPORT1-SCOPE-CONTROLS', 'scripts/live/test_suite_scope_controls.cjs');
  const DBLAST = '            "$Q EXAM-CATEGORIES-LIVE -- node scripts/live/test_exam_categories.cjs"\n';
  const TAILHEAD = ['COURSE-UX-1-LIVE scripts/live/test_course_ux1.cjs', 'SYLLABUS-MAP-B1-LIVE scripts/live/test_syllabus_map_b1.cjs', 'SYLLABUS-MAP-B2-LIVE scripts/live/test_syllabus_map_b2.cjs', 'SYLLABUS-MAP-B3-READER-LIVE scripts/live/test_syllabus_map_b3_reader.cjs', 'SINGLE-SOURCE-LIVE scripts/live/test_single_source.cjs'].map((x) => L(...x.split(' ')));
  let overBudget = WF;
  for (const l of TAILHEAD) overBudget = mut(overBudget, l, '');
  overBudget = mut(overBudget, DBLAST, `${DBLAST.replace(/\n$/, ' \\\n')}${TAILHEAD.join('').replace(/ \\\n$/, '\n')}`);
  const DBFREE_LAST = '            "$Q CONTENT-PURGE-169-LIVE --keep-log $RUNNER_TEMP/gate-logs -- node scripts/live/test_content_purge_169_live.cjs --post http://localhost:3100"\n';
  const cases = [
    ['a gate dropped (MOCK-MEDIUM-LIVE)', 'coverage', mut(WF, MM, '')],
    ['a gate duplicated (CA1-TAXONOMY-LIVE also in dbtail)', 'coverage', mut(WF, MM, MM + L('CA1-TAXONOMY-LIVE', 'scripts/live/test_ca1_taxonomy.cjs'))],
    ['conflicting gates in parallel shards (dbtail no longer waits for live-gates)', 'conflicts', mut(WF, '    needs: [live-queue, live-gates, live-journeys]\n', '    needs: [live-queue, live-journeys]\n')],
    ['a conflicting gate moved into the parallel dbfree shard (SYLLABUS-ALIAS-GUARD-LIVE)', 'conflicts', mut(mut(WF, AG, ''), DBFREE_LAST, `${DBFREE_LAST.replace(/\n$/, ' \\\n')}${AG.replace(/ \\\n$/, '\n')}`)],
    ['a shard over budget (5 tail gates moved to the end of db)', 'budget', overBudget],
    ['an order constraint broken (SYLIMPORT1-SCOPE-CONTROLS before SYLIMPORT1)', 'order', mut(WF, SY + SC, SC + SY)],
    ['a shard run in parallel inside (a second with-server list in the background)', 'sequential', mut(WF, '            "$Q LOGO-UX1-E2E -- node scripts/e2e/logo-ux1.cjs"\n', '            "$Q LOGO-UX1-E2E -- node scripts/e2e/logo-ux1.cjs" &\n          node scripts/live/with-server.cjs --port=3200 -- "$Q X -- true" &\n          wait\n')],
    ['dbtail without its orphan-session check', 'setup', WF.replace(/(live-gates-tail:[\s\S]*?)      - name: Orphan-session check \(always; never terminates\)\n {8}if: always\(\)\n {8}run: [^\n]*\n/, '$1')],
    ['dbtail without its network probe', 'setup', WF.replace(/(live-gates-tail:[\s\S]*?)          node scripts\/ci\/run-quiet\.cjs --id NET-PROBE [^\n]*\n/, '$1')],
    ['a timeout above 52', 'budget', mut(WF, '          - shard: dbtail\n            timeout: 45\n', '          - shard: dbtail\n            timeout: 60\n')],
    ['live-serial not waiting for dbtail', 'order', mut(WF, 'needs: [live-queue, live-journeys, live-gates, live-gates-tail]', 'needs: [live-queue, live-journeys, live-gates]')],
  ];
  const missed = [];
  for (const [name, kind, w] of cases) {
    if (w === WF) { missed.push(`${name} (no change)`); continue; }
    const r = ALL(w);
    if (r[kind].length === 0) missed.push(name);
    else if (process.env.CI_LEAN2_DEBUG) console.log(`        control "${name}" → ${r[kind][0]}`);
  }
  assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  return `${cases.length}/${cases.length} caught`;
});

check('D-8', '(info) the conflict-connected component that forces the sequential cut', () => {
  // union-find over the db list by shared groups
  const parent = Object.fromEntries(OLD_DB_ORDER.map((g) => [g, g]));
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const g of Object.values(CONFLICT_MAP)) for (const x of g.gates.slice(1)) parent[find(x)] = find(g.gates[0]);
  const comp = {};
  for (const g of OLD_DB_ORDER) (comp[find(g)] = comp[find(g)] || []).push(g);
  const big = Object.values(comp).sort((a, b) => b.length - a.length)[0];
  const secs = big.reduce((t, g) => t + MEASURED[g], 0);
  assert(secs > SHARD_BUDGET_S, `the largest component is ${(secs / 60).toFixed(1)} min — a PARALLEL split may now be possible (revisit CI-LEAN-2)`);
  return `${big.length} gates, ${(secs / 60).toFixed(1)} min > 35 → no parallel split of the db group fits; outside it: ${OLD_DB_ORDER.filter((g) => !big.includes(g)).join(', ')}`;
});

console.log(`\nCI-LEAN-2-DB-SHARDS: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
