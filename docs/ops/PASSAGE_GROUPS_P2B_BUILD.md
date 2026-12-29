# PASSAGE-GROUPS P2b — build report (29 Dec 2026)

Owner order 29 Dec: mockup "P2b · Practice" APPROVED, Q4 accepted, DB turn free, build now. Branch
`feat/passage-groups-p2b` from origin/main 2071c432 (K-14 + stopgap live). Status: **OPEN** — waiting on (1) the
named OK for the pinned-gate changes below (#175), (2) the screenshots, then the DB window.

## 1. Migration 194 (number confirmed: the newest on main is 20261227000193)

`supabase/migrations/20261229000194_passage_groups_p2b.sql`, rollback `docs/database/rollback/194_rollback.sql`.

- Widens ONLY 4 functions: `fn_check_practice_answer`, `fn_memory_lock_add`, `fn_memory_lock_answer`,
  `fn_generate_mistake_drill`. Each body is byte-identical to the live one (167 / 193) except ONE condition:
  `fn_qf_version_is_servable(X)` → `(fn_qf_version_is_servable(X) OR fn_qf_passage_member_servable(X))`
  (the 192 member check: a question of a current, PUBLISHED version of a published passage, not time-sensitive).
- `fn_qf_version_is_servable` unchanged (servable md5 pinned in the preflight and the proof).
- **No new SECURITY DEFINER.** The 4 stay DEFINER with `search_path=""`, the same grants (no anon, authenticated
  EXECUTE). The SECDEF count is proved unchanged in the proof, so neither SECDEF-RATCHET nor the SECDEF-total pins move.
- `$pre$`: the 192 helper must exist; the 4 old bodies pinned by `md5(pg_get_functiondef)`; servable pinned.
- `$proof$`: DEFINER / search_path / grants / md5(prosrc) after-pins for the 4 (the 167 format, so SH-0b can read
  them), servable unchanged, SECDEF count unchanged.
- PAY-1 B2b blocks (open attempt / PRO-reserved), the student-visible checks, the advisory locks: untouched.

**Local throwaway proof** (`scripts/db/test-passage-groups-p2b-local.cjs --port=54394`, PostgreSQL 127.0.0.1 only,
built from the pre-193 backup + 193): **11/11 PASS** — catalog, practice / Memory Lock add + answer / drill on a set
member, refusals (set in review, time-sensitive member, time-sensitive single → all 4 refuse), servable still false
for a member, NC-1…3, preflight + rollback round trip (bodies restored byte-exactly; a second apply refused).

## 2. App changes

- Topic practice serves whole sets, in passage order, never cut; a set counts as its n questions; a set is offered in
  topic T when any of its questions is in T (Q4); a reserved, missing or unpublished member drops the whole set; a
  failed set read serves no set (singles only).
- Diagnostic: singles only. Live tests, battles, adaptive, Daily 10Q, lesson embeds: unchanged.
- Practice UI: passage column from 1280 px, passage first + "Go to question ↓" below that, set strip 1…n.
- Memory Lock + drill: one question with "Show the passage" folded. The stopgap is removed (helper file and gate
  deleted; Memory Lock serves set questions again; the vault card and the detail page offer "Drill").
- Landing: the public question counter counts set questions on a published passage; the samples stay set-free.
- Free limits OFF: no effect (no limit code touched).

## 3. Gates

- New **PASSAGE-GROUPS-P2B** (offline, replaces PASSAGE-GROUPS-P2A-STOPGAP in ci-gates.yml and the pin): 12/12,
  27/27 negative controls.
- New **PASSAGE-GROUPS-P2B-LIVE** (dbtail after P2A-LIVE, 60 s estimate / cap 180, `passed: 6`): registered in
  ci-gates.yml, ci-speed1-gate-pin.json, live-gate-caps.json, CI-LEAN-2-DB-SHARDS (order, caps, conflict group),
  CI support canon. CI-LEAN-2-DB-SHARDS 8/8, CI support 20/20, LIVE-ISOLATION-1 8/8, CI-SPEED-1-B pass.
- Unchanged and passing: F2 13/13, F5 7/7, MISTAKE-VERSION-1 7/7, REVIEW-STUDENT-FIXPACK 13/13, P2A 17/17,
  SEC-HARDEN-167 (offline) 87/87, MOCK-RULES-2A, PAY1-B2B 14/14, PAY1-B3 8/8, QF-1 84/84, LESSON-EMBED-SERVABLE 7/7,
  DRILL1 / QBKEY1 offline.

### 3.1 Wide gate search (every script naming one of the 4 functions)

| Gate | What it does with the 4 | After 194 |
|---|---|---|
| SEC-HARDEN-167-LIVE SH-0b | pins md5(prosrc) of practice / mlAdd / mlAnswer to the 167 proof | **FAILS — needs change A** |
| MOCK-RULES2A-LIVE M-R | `--pre` only: 193 + rollback round trip, before = after (no fixed value) | no change (not run in `--pre` after 193) |
| MOCK-RULES2A-LIVE NC-5 | mutates the drill text from the 193 file inside a rolled-back savepoint | no change (anchor present in 194 too; rolled back) |
| PAY1-B2B / PAY1-B3 / PAY1-REVOKE / FLAGS-LIVE | call the functions (paths D / F, limits, grants) | no change (servable questions behave as before) |
| QBKEY1 K-9b | pins trigger functions only | no change |
| F2 / F5 / MISTAKE-VERSION-1 / DRILL1 / QF-1 / TYPES-1 B2 / REVIEW-STUDENT-FIXPACK | source / wiring text | pass |

## 4. Pinned checks — exact before / after (APPLIED 29 Dec after the owner's named OK, #175)

**Applied 29 Dec 2026** (owner: "Approved EXACTLY (#175): A–D as in §4", with conditions A–D). Results:
- A: SH-0b now expects the 3 pins from 194's proof (practice 18c9895b…, mlAdd e36112f9…, mlAnswer b51adb7a…); the other 6
  keep the 167 pins. SEC-HARDEN-167 offline 87/87. Condition A (main's code before the apply, the lane's after) is run in
  the DB window (§6).
- B: PG-07 10/10 gate checks, 13/13 controls; all 5 new controls fail when broken, each for its own reason (a missing
  guard, the widened select, the unfiltered read, the landing guard). **Two implementation details beyond the text below**,
  needed for the approved rule to work, reported to the owner:
  1. after the pinned selects are blanked, the rows' property names are stripped too (`.passage_versions` and
     `passage_versions:` only — `r.passage_versions`, a type field). `.from("passage_versions")` and a new embed
     `passage_versions(…)` are still caught; a sixth control proves it ("a P2b file reads the passage table directly").
  2. a pinned P2b read still counts toward `checked >= 7` (it is counted before it skips the `.is` test), so the floor
     stays 7 (7 student selections found).
- C: PUBLIC-STATS 5/5; S-4 count 10; condition C asserted: the draft set is not counted (the same world with that set
  published counts exactly +1); S-6 21/21.
- D: COVERAGE-PAGING 7/7; CP-6 / CP-7 new reads paged (order id + range); the old unpaged reads and the range-ignoring
  fake still fail (1,000 of 2,500).


The six from Step 0 §6.1: SH-0b (A), MOCK-RULES2A-LIVE (no change, §3.1), PG-07 (B), QBKEY1 K-14 (done 29 Dec,
2071c432), PUBLIC-STATS (C), COVERAGE-MAPPINGS-PAGING (D). D now covers CP-6 as well as CP-7: CP-6 pins the
practice pool read, and P2b changes it.

### A. SEC-HARDEN-167-LIVE SH-0b — security (`scripts/live/test_security_hardening_167_live.cjs:121`)

Before:
```js
const AFTER = pinsOf(SQL.slice(SQL.indexOf('DO $proof$')));
```
After:
```js
// PASSAGE-GROUPS P2b (194, owner OK by name): practice / Memory Lock add + answer were re-created by 194 (one condition
// widened each); their after-pins come from 194's proof, every other function keeps the 167 after-pin
const SQL194 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261229000194_passage_groups_p2b.sql'), 'utf8');
const AFTER194 = pinsOf(SQL194.slice(SQL194.indexOf('DO $proof$')));
const AFTER = { ...pinsOf(SQL.slice(SQL.indexOf('DO $proof$'))), ...Object.fromEntries(Object.entries(AFTER194).filter(([, v]) => v)) };
if (!['practice', 'mlAdd', 'mlAnswer'].every((k) => AFTER194[k]) || Object.values(AFTER194).filter(Boolean).length !== 3) throw new Error('194 proof pins: want exactly practice / mlAdd / mlAnswer');
```
Effect: SH-0b expects practice `18c9895b…`, mlAdd `e36112f9…`, mlAnswer `b51adb7a…` (194's proof); the other 6 keep
the 167 pins. SH-0 (`--pre`, the 167 round trip) is not touched. The offline SEC-HARDEN-167 check of the live file
(LIVE_IDS) stays green.

### B. PASSAGE-GROUPS-P1 PG-07 — data integrity (`scripts/test_passage_groups_p1.cjs:367-403`, controls 537-544)

Before: every student selection of published, non-time-sensitive questions must carry
`.is("passage_version_id", null)`; only `P2A_READERS` may embed `passage_versions(title, passage_text, passages(kind))`.

After (added below `P2A_READERS`):
```js
// PASSAGE-GROUPS P2b (migration 194, owner OK by name, #175): practice (whole sets) and the landing count may return a set
// question — ONLY through these exact selects, and only while the same file keeps every published-passage guard below.
const P2B_SET_READS = {
  'lib/practice/server.ts': {
    selects: [
      'id, question_id, passage_version_id, passage_position, questions!inner(status, time_sensitive, exam_id, canonical_topic_id), passage_versions!inner(language, question_count, is_current, lifecycle_status, passages!inner(status))',
      'id, canonical_topic_id, question_versions!inner(id, passage_version_id)',
      'id, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status))',
      'id, question_id, language, question_text, question_image_url, options_type, passage_version_id, passage_position, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status)), question_options(option_key, option_text, option_image_url, order_index), questions!inner(canonical_topic_id, status, time_sensitive, question_sources(source_type, exam_name, year, exam_date, shift))',
    ],
    guards: [
      'if (!pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;',
      'if (!group || out[group] || !pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;',
      'passageServable: Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && one(pv.passages)?.status === "published"),',
      'if (primary.passageVersionId && !primary.passageServable) return null;',
    ],
  },
  'lib/landing/public-stats.server.ts': {
    selects: ['id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))'],
    guards: ['return Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && pa?.status === "published");', '&& onPublishedPassage(q.question_versions)).length;'],
  },
};
```
In `ruleNoStudentPath`, before the passage-table test: for a P2B file, each guard and each select must be there
exactly once (else an open item), and the pinned selects are blanked before the passage-table regex. In the
statement loop, a statement whose text holds one of the pinned selects skips the `.is(…null)` test. Everything else
is unchanged (other student files, the Daily 10Q pool, P2A_READERS, `checked >= 7`).

Controls — before: `practice serves a set question` (removes `.is("passage_version_id", null); // PASSAGE-GROUPS P1`).
After, that control is replaced by five:
- practice without the published-passage check (wholeSets: `if (!pv) continue;`);
- practice shows a set question on an unpublished passage (drops the `passageServable` return);
- practice widens a P2b select (adds `passage_versions(passage_text)` to the pool select);
- practice adds a new unfiltered student read;
- the landing count without `onPublishedPassage`.

The `public samples show a set question` control anchor gets the comment's new wording
(`// PASSAGE-GROUPS P1 / P2b`).

### C. PUBLIC-STATS S-2/S-3, S-4, S-6 — other (`scripts/test_public_stats.cjs:59-66, 195-241`)

- S-2/S-3 `ALLOWED_SELECTS`, before: `'id, canonical_topic_id, question_versions!inner(id)'`. After, in its place:
  `'id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))'`
  (passage status columns only; no text, no user data).
- S-4 world, added: one question on a published set (counted) and one on a draft-passage set (not counted); the
  expected count goes +1.
- S-6 controls, before:
  - `'a passage-set question counted'` removes `.is("question_versions.passage_version_id", null) // PASSAGE-GROUPS P1…`;
  - `'a passage-set sample shown'` anchors on `.is("passage_version_id", null), // PASSAGE-GROUPS P1: a question of a passage set is not served yet (P2)`.
- S-6 controls, after:
  - `'a set question on an unpublished passage counted'` replaces `&& onPublishedPassage(q.question_versions)).length;` with `).length;`;
  - `'a passage-set sample shown'` anchors on `.is("passage_version_id", null), // PASSAGE-GROUPS P1 / P2b: the landing samples stay set-free (no passage on the landing)`.

### D. COVERAGE-MAPPINGS-PAGING CP-6 + CP-7 — other (`scripts/test_coverage_mappings_paging.cjs:303-380`)

- CP-6, before: the old-variant slice starts at `async function servableByTopic(`, which no longer exists, so the old
  copy loses `setKeys` and the check fails with "setKeys is not defined". The "same filters" check compares against
  the P1 read.
  After:
  - the slice anchors on `async function practicePool(` and ends at `  const setKeys = new Set<string>();`;
  - the old text's select becomes `question_versions!inner(id, passage_version_id)` and the `.is("question_versions.passage_version_id", null)` line is dropped, with this comment: `// PASSAGE-GROUPS P2b: set members join through wholeSets (P2B gate)`;
  - the rest is unchanged: whole pool at 999 / 1,000 / 2,500, order + range, same picks, reserved dropped, failed read → no pool.
- CP-7, before: the old landing read with `question_versions!inner(id)` and `.is("question_versions.passage_version_id", null)`.
  After: the old text takes the P2b select and drops the `.is` line. The "same filters" check then pins:
  - the published / current / PUBLISHED / time-sensitive filters, plus `.order("id")` / `.range`;
  - the passage filter, now `onPublishedPassage`, which PUBLIC-STATS S-4 / S-6 and PG-07 pin.

## 5. Screenshots (fixture build, test data only, local only)

`app/(fixture)/dev/practice-set-fixture/page.fixture.tsx`: `?screen=practice|ml|drill`, a fixture build only
(EXAM_UX_FIXTURE=1, production 404, no data reads). The shots are in the scratchpad, not in the repo.

## 6. Next (in order, after the OKs)

1. Apply A–D (named OK) → offline N/N (HEAVY-LOCK) → server checks (route caps, root CSS ≤ 41,472 B; over → STOP).
2. DB window, before the nightly (#199):
   - CI-DB-WAIT → backup `pre-194` verified → TLS;
   - `--pre`: P2B-LIVE `--pre`, plus every gate the wide search names, plus the pinned-text check;
   - dry run → owner **"go DB"** → apply → verify → types → offline N/N.
3. Owner **"release"** → push + deploy → ONE live dispatch (database change).

## 7. Offline + server checks (29 Dec) — STOP: over budget

- Offline list: **281/281** (after fixes 817a148c: QA-NULL-TIER-170 R-4 set_config name, GATE-LOG-ALWAYS G-8 P2B-LIVE =
  security, QA-EXAM-GUARD Q-13 audit row, TYPES-1 unknownAs 83, DESIGN-V2-LEDGER pill on the badge token). Local 194
  proof re-run 11/11.
- Server checks (fixed CI key, Node 20): every mode PASS except **ROUTE-JS-BUDGET** — 5 over:

| Route | Measured | Cap | Over | Cause |
|---|---|---|---|---|
| css:/layout | 41,529 B | 41,472 B | +57 B | 6 new classes of the practice passage column (xl:gap-6, xl:items-start, xl:sticky, xl:top-4, xl:max-h-[calc(100vh-6rem)], xl:overflow-y-auto) |
| /(site)/practice/session/page | 136,338 B | 134,144 B | +2,194 B | the set strip, passage column, inline passage + "Go to question", Memory Lock fold (practice-runner) |
| /(site)/memory-lock/session/page | 136,338 B | 134,144 B | +2,194 B | the same runner |
| /(site)/mistakes/drill/page | 137,942 B | 137,728 B | +214 B | the passage fold (PassageFold from P2a) in the drill runner |
| /(site)/mock-tests/[id]/result/page | 146,611 B | 146,432 B | +179 B | the new P2b strings in content/practice.ts, which the report-question button (on the result page) imports whole |

Owner rule: root CSS over 41,472 B → STOP. No cap raised, no DB action.

### 7.1 Trim (owner 29 Dec: "Trim first, no visual change") — 7ad36880, 602a5f61 + comment fix

- Root CSS: the passage column uses only classes main ships (`gap-y-4 gap-x-6`; `sticky top-4 overflow-y-auto self-start`
  unprefixed on the column that is hidden below 1280 px; max height inline; the card keeps its natural height in a plain
  wrapper); the set page width is inline (48rem below 1280 px, 72rem from 1280 px; lib/practice/set-layout.ts). Tailwind
  v4 scans every file, comments included: the last 46 raw bytes came from a code comment naming the old class.
  **Root CSS 41,471 B ≤ 41,472 B** (the measuring build's stylesheet without that one rule; the next CI build re-measures).
- The 3 set texts moved to content/practice-sets.ts (the report-question button no longer carries them).
- Screenshots re-shot from a fixture build and compared pixel by pixel with the approved 13: 12 identical, 1 (drill
  1366 open, a page the trim did not touch) 384 px with a channel delta of 1–3 / 255 (rendering noise). External
  requests 0.
- Measuring build (server checks, fixed CI key, 7ad36880; the later width change is a server-component style, no client
  JS): still over, caps for the owner's named OK (measured, rounded up to the next 0.5 KiB):

| Route | Measured | Cap now | Over | Proposed cap |
|---|---|---|---|---|
| /(site)/practice/session/page | 136,383 B | 131.0 KiB (134,144 B) | +2,239 B | **133.5 KiB = 136,704 B** |
| /(site)/memory-lock/session/page | 136,383 B | 131.0 KiB (134,144 B) | +2,239 B | **133.5 KiB = 136,704 B** |
| /(site)/mistakes/drill/page | 137,904 B | 134.5 KiB (137,728 B) | +176 B | **135.0 KiB = 138,240 B** (the passage fold itself) |
| /(site)/mock-tests/[id]/result/page | 146,573 B | 143.0 KiB (146,432 B) | +141 B | **143.5 KiB = 146,944 B** (no file it imports changed; a shared-chunk shift) |

## 8. DB window (29 Dec) — up to the owner's "go DB"

- Caps set as approved (99bc19e6); offline **281/281** (13:16Z).
- CI-DB-WAIT idle 13:16Z; main = origin/main 2071c432; newest migration on main 193.
- Backup `pre-194-2026-12-29T13-16-31-resilient`: 206 tables, 36,135 rows, manifest verified 100%.
- TLS: 4/4 public roots (GitHub, Cloudflare, Supabase + one more host), no interception.
- Pinned-text check: 89 literal + 186 regex pins on the old bodies, 0 stale (control: 17 caught).
- `--pre`, one gate at a time (CI-DB-WAIT idle 13:21Z): lane code — PASSAGE-GROUPS-P2B-LIVE `--pre` 10/10, P2A-LIVE 11/11,
  MOCK-RULES2A-LIVE all pass, PAY1-B2B, PAY1-B3, PAY1-REVOKE all pass, FLAGS-LIVE 4/4 (4 sign-in checks CI-only),
  QBKEY1 14/14, SECDEF-RATCHET 8/8; **main's code (2071c432): SEC-HARDEN-167-LIVE 33/33, SH-0b on the old pins**.
- Dry run (CI-DB-WAIT idle 13:31Z): `DRY-RUN OK (rolled back)` in 815 ms, sha256 a564a05e….
- Next on "go DB": a fresh backup if the 13:16Z one is older than 60 min → apply → verify → ledger → types → post-apply
  gates (SH-0b on the lane's code: live md5 = the 194 pins) → offline N/N → "release".

### 8.1 194 APPLIED (owner "go DB", 29 Dec)

- CI-DB-WAIT idle 13:46Z; backup 13:16Z (30 min, valid). **194 APPLIED 13:46:35Z** + ledger row (917 ms, sha256 a564a05e…).
- Verify (read-only): practice 18c9895b…, mlAdd e36112f9…, mlAnswer b51adb7a…, drill 4a849e2a… = the proof pins; all
  DEFINER, search_path "", no anon, authenticated EXECUTE; servable unchanged (7626d8dc…); member 22099a12…; **SECDEF 162
  (unchanged)**; ledger APPLIED (one row).
- types/database.ts regenerated: identical (no signature changed).
- Post-apply gates, lane code, one at a time (CI-DB-WAIT idle 13:47Z): P2B-LIVE 6/6, **SEC-HARDEN-167-LIVE 33/33 (SH-0b: live
  md5 of the 3 changed functions = the 194 pins; the other 6 = the 167 pins)**, P2A-LIVE 11/11, MOCK-RULES2A-LIVE, PAY1-B2B,
  PAY1-B3, PAY1-REVOKE all pass, FLAGS-LIVE 4/4, QBKEY1 14/14, SECDEF-RATCHET 8/8.
- Offline **281/281** (14:28Z). Rollback ready: docs/database/rollback/194_rollback.sql (proven on the throwaway DB, L-1b).
- STOP for the owner's "release" (push + deploy + ONE live dispatch, before the 21:00Z nightly).

### 8.2 RELEASED + dispatch 52556731600 RED (one gate, lane miss)

- Owner "release": offline 281/281 on bffc6d97 → ff push 2071c432..bffc6d97 15:18Z; push run 52550664337 green;
  cloudflare-deploy 52554750326 green; prod /api/health bffc6d9; anonymous smoke: / /practice /mock-tests 200,
  /memory-lock /mistakes 307 → sign-in, /dev/practice-set-fixture 404.
- ONE live dispatch 52556731600 (live, admin_mfa=true), 15:50–16:56Z: **red on one job** — live-gates (dbtail):
  EXAM-INTAKE-E2-LIVE **L-0a** (class "other"). Every other job green: security (27), db (45), dbfree, pages, journeys,
  serial, server-checks, offline; P2B-LIVE, P2A-LIVE, P1-LIVE passed inside dbtail.
- Cause: L-0a allows only listed migrations after 154; 194 was not added (P2a added 192 in the same place). Deterministic,
  not a flake; no app or database fault. The local `--pre`/post-apply list did not include this gate (it names no function).
- Fix (local, unpushed): 194 added to the L-0a list. EXAM-INTAKE-E2-LIVE locally after CI-DB-WAIT (16:57Z): 18/18.
- `gh run rerun --failed` would rerun bffc6d97's code and fail again; the fix needs a push (owner "release").
