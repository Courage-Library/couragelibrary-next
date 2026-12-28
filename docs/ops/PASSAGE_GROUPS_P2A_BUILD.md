# PASSAGE-GROUPS P2a — build report (mocks take reading / cloze sets)

**Status: BUILT locally, 28 Dec 2026. Not pushed. Migration 192 NOT applied.**
Branch `feat/passage-groups-p2a` in `C:\cl-passage-groups`, on main b9037390. Waits for the owner:
1. the named OKs in §5.1 (two gate changes) and the route-cap raises in §6;
2. "go DB" for 192 (§7);
3. "release" for the push.

Built from the P2 Step 0 report (`PASSAGE_GROUPS_P2_STEP0.md`) and the owner's §9 answers of 27 Dec 2026.

## 1. What changes for a student (plain words)

- A mock can now hold a **set**: one passage and its questions (reading or cloze). A set always goes in **whole**, in its own
  question order, inside one section.
- **The exam screen** (`/mock-tests/[id]/take`):
  - From 1280 px wide: the passage is its own column left of the question, with its own scroll and its own watermark. Moving
    inside the set keeps the passage where the student left it.
  - Below 1280 px (phones, tablets, small laptops): the passage sits above the question in the one scroll area, and ends in
    a **"Go to question ↓"** link.
  - The palette draws a thin blue line under the numbers of a set.
  - A mock without sets looks exactly as before (gated: §5).
- **The result / solution page:** beside a set question (above it below 1280 px): "Set 2 · 3 of 5 right", the passage, and
  buttons to the other questions of the same passage.
- **Mistake Vault** (list and detail): a folded **"Show the passage"** under a set question.
- **Admin, pattern page:** the new setting is shown read-only: "Up to 2 passage sets per section" (or "No passage sets").
- **Live tests** refuse a mock that holds a set, the same way they refuse "choose one" sections (create, freeze, start).
- **Unchanged in P2a** (owner §9): practice, Memory Lock, drills, battles, adaptive and Daily 10Q still never serve a set
  question (the servable check stays closed); public counters do not count set questions yet (P2b); no solution highlight
  (P3).

## 2. Migration 192 (`supabase/migrations/20261227000192_passage_groups_p2a.sql`, rollback `docs/database/rollback/192_rollback.sql`)

- **Setting:** `exam_patterns.max_passage_sets_per_section` SMALLINT NOT NULL DEFAULT 2, 0–10. 0 = no sets.
- **Builder (`fn_mock_build`):** each section is filled oldest first, by one list of singles and sets:
  - a single is ordered by its question's creation date, a set by its **passage's** creation date (owner §9 answer 3);
  - a set is taken only if it is under the pattern's maximum, **fits whole** in the room left, all its questions are in the
    section's subject, servable as a set member, in the mock's medium and unused elsewhere; otherwise it is skipped, never
    cut;
  - set questions are written in passage order.
- **Complete = whole sets:** `fn_mock_build_state` reports "complete" only when every set in the mock is whole, in one
  section and in passage order. The existing publish guard uses "complete", so a broken set can never be published.
- **Guard:** a mock question must be servable **or** a member of a published, current set (`fn_qf_passage_member_servable`).
  `fn_qf_version_is_servable` itself is NOT changed.
- **Readiness counts (`fn_mock_eligible_counts`):** add the questions of whole eligible sets when the setting is above 0.
  This is an upper bound; the builder's `MOCK_SHORT` stays exact.
- **Security:** no new SECURITY DEFINER. The 3 new functions are INVOKER, `search_path ''`, service_role only. The replaced
  builder, state and guard keep SECURITY DEFINER; the counts stay INVOKER. No grant to anon or authenticated.
- **Preflight:** refuses unless the four live bodies match the 161 / 163 text byte for byte (md5) and the servable body is
  the 190 one. A second apply is refused.
- **Rollback:** restores the four bodies byte-exactly and drops the 3 functions and the column. It refuses while any mock
  holds a set question or any pattern's setting is not 2.

**Local proof** (throwaway PostgreSQL 17 from backup pre-190, 190 + 192 applied, nothing else touched):
`node scripts/db/test-passage-groups-p2a-local.cjs --port=54392` → **17/17**. That covers B-0 … B-9, 4 negative controls,
the preflight re-run refused, and the rollback round trip (md5 equal to 161 / 163, then 192 applies again).

## 3. App changes

| Area | Files |
|---|---|
| Session / result data | `services/assessment.service.ts` (console + result selects read the passage version **through the question version the mock pinned**; `passages` map + `passage` ref per question) |
| Pure helper | `lib/assessment/passage-groups.ts` (`groupPassages`: opaque group `p1`, `p2` …, never a passage id — rule P3-05) |
| Console | `app/(exam)/mock-tests/[id]/take/player-client.tsx`, `components/assessment/passage-block.tsx`, `components/assessment/question-palette.tsx` |
| Result | `components/assessment/result-view-client.tsx` (`PassageReview` in the list and the phone review mode) |
| Vault | `services/mistake.service.ts` (the passage of the **answered** version, admin client, the student's own rows only), `components/assessment/passage-fold.tsx`, `components/mistakes/mistake-card.tsx`, `app/(site)/mistakes/[id]/page.tsx` |
| Live tests | `lib/mocks/passage-guard.ts`, `services/live-test-runner.service.ts`, `services/live-test-foundation.service.ts` (fail closed) |
| Admin | `services/admin.service.ts` (a separate read: an error only hides the line), `components/admin/admin-sections-manager.tsx` |
| Types | `types/database.ts`: the column added by hand in the generator's format. **Regenerate after the apply** (TYPES-1 T-01 compares with the live schema and fails until then: expected) |
| Fixture | `app/(fixture)/dev/exam-fixture/page.fixture.tsx`: `?passage=1` (questions 81–85 one set; fixture builds only) |

Reading time: the time a student spends reading falls on the set's first question (time per question, as the Step 0 said).

## 4. Known limits (by the owner's rule, recorded)

- **Greedy, oldest first:** with room for 5 and an older single before a set of 5, the builder takes the single and is
  short, although "set only" would fit. This follows the decided rule (oldest first; a set never cut).
- The readiness count is an upper bound (it ignores fit and the maximum); the builder's `MOCK_SHORT` is exact.

## 5. Gates

New:
- **PASSAGE-GROUPS-P2A** (offline, `scripts/test_passage_groups_p2a.cjs`): **17/17**, 6 negative controls. It checks the 192
  text (pins, INVOKER, grants, servable untouched), the opaque groups (P3-05), the session, the live-test refusal (fail
  closed), the console markup, escaped plain text, the palette (byte-identical without a set), result, vault, and the
  setting read-only. PA-11 (+ N-4 … N-6): the screenshot fixture exists only in EXAM_UX_FIXTURE=1 builds (a
  `.fixture.tsx` page, 404 on production or without the flag, no data reads, noindex, fake ids, no e-mail address).
  FAKE-SUPABASE-FENCE F-1 also scans it (the page never touches the fake Supabase; 1,325 files clean) and EXAM-UX-1 X-9
  walks it as one of the 3 files of `app/(fixture)`.
- **Screenshots** (owner 28 Dec, fixture build, test data only, 0 requests left the machine): 13 PNGs in
  `docs/design/screens/passage-groups-p2a/` from `app/(fixture)/dev/passage-fixture/page.fixture.tsx`
  (`?screen=result|vault|admin`) and `/dev/exam-fixture?passage=1`, at 1366 × 768 and 390 × 844.
- **PASSAGE-GROUPS-P2A-LIVE** (`scripts/db/test-passage-groups-p2a-local.cjs --live`, dbtail after P1-LIVE, rolled back,
  own cycle year 2072, QA exam + QA bank topic + QA admin only): **11 checks** in CI.
  - The 4 negative controls run only locally and in `--pre`, because a broken copy of a function is DDL (LIVE-GATE-NO-DDL,
    LIVE-ISOLATION I-5).
  - Time: a 60 s estimate with cap 180; re-pin from the first dispatch after 192.

### 5.1 Changes that need the owner's OK by name

1. **EXAM-UX-1** (`scripts/test_exam_ux1.cjs`, layout + watermark):
   - X-1 allows a **third** vertical scroll area only when it is the passage column (`hidden … xl:block`, shown only while
     the question has a passage);
   - X-6 also requires the passage column's own watermark, with the same content, lighter;
   - controls 33 → 36: "passage column watermark removed", "passage column scrolls below 1280 px", "a third scroll area
     without a passage". The two old watermark controls now target the question area's watermark explicitly. All 36 are
     caught; 10/10.
2. **PASSAGE-GROUPS-P1 PG-07** (`scripts/test_passage_groups_p1.cjs`, data integrity: "no student file reads the passage
   tables"):
   - exactly three P2a readers are allowed: `services/assessment.service.ts` (2 embeds), `services/mistake.service.ts`
     (1) and the pure `lib/assessment/passage-groups.ts` (0, no database call);
   - each may name the passage only as the embed `passage_versions(title, passage_text, passages(kind))` of a question
     version it already holds. No direct read of the passage tables, no set function;
   - +3 controls: a direct read, a third embed, and the pure module reading the database. 8/8 caught; 10/10.

### 5.2 Registry changes (not security; listed)

- CI-LEAN2 db shards: P2A-LIVE in the old db order after P1-LIVE; estimate 60 s, cap 180; conflict groups PATTERN-QA and
  QUESTIONS-QA.
- `live-gate-caps.json` and the CI-SCRIPTS canon list.
- `ci-speed1-gate-pin.json`: `PASSAGE-GROUPS-P2A` in offline_added; `PASSAGE-GROUPS-P2A-LIVE` passed 11.
- `_qa-mock.cjs` CYCLE_YEARS `PASSAGE-GROUPS-P2A: 2072`. This shifted LIVE-ISOLATION's evidence line 96 → 99.
- `scripts/live/gate-classes.json`: PASSAGE-GROUPS-P2A-LIVE classed **security** (no automatic retry; a FAIL or a
  time-out means stop and ask). It checks the grants and function security (B-0). P1-LIVE is "other"; say if you want "other".
- EXAM-INTAKE-E2-LIVE L-0a (PINNED-GATES-1): `000192_passage_groups_p2a.sql` → PASSAGE-GROUPS-P2A-LIVE + PASSAGE-GROUPS-P2A,
  as 190 was listed. L-0a reads the migration files, so without this entry it would fail as soon as 192 is on main.
- `192_rollback.sql`: the `ROLLBACK-CHAIN: run first: none` line (ROLLBACK-CHAIN gate).

### 5.3 Gates checked and unchanged

The 85 offline gates that read a changed file all pass, except:
- the two changed above;
- TYPES-1 T-01 (expected until the regeneration after the apply);
- IMAGE-SLOTS: importer only; it hit my local 180 / 420 s cap under the machine's load. The full offline list decides.

The unchanged gates include:
- MOCK-MEDIUM, MOCK-SAFETY, SECTION-CHOICE-GROUP, MOCK-SECTION-PATTERN, EXAM-QUESTION-LINK, QF1, ROW-LIMIT-FIX (their pins
  hash their own migration texts);
- PAY1-B2B (P3-05), QBKEY1, RESULT-SEC1, PROCTOR-LOG1, F3-PLAYER, UNDERLINE-RENDER, F4-RESULT, RESULT-UX1,
  MISTAKE-VERSION1, PLAYER-RESUME;
- PATTERN-INTAKE-P1, EXAM-INTAKE-E2, LESSON-EMBED-SERVABLE.

## 6. Size and route caps (proposal for the owner's named OK)

Measured on the final code (server checks 28 Dec 2026 22:06Z, Node 20). Every other server check passed: build, sharp
trace, stable key, fence, the 9 server-mode probes, and log-scan 0 findings.

| Route | Measured | Cap today | Over | Proposed cap (owner OK by name) |
|---|---|---|---|---|
| `/(exam)/mock-tests/[id]/take/page` | 154,118 B | 153,088 B (149.5 KiB) | +1,030 B | **154,624 B (151.0 KiB)**, 506 B left |
| `/(site)/mock-tests/[id]/result/page` | 145,740 B | 144,896 B (141.5 KiB) | +844 B | **146,432 B (143.0 KiB)**, 692 B left |
| `css:/layout` (root CSS, every page) | 41,372 B | 41,369 B | +3 B | **41,472 B (40.5 KiB)**, 100 B left |

- The Mistake Vault list and detail and the admin pattern page stay under their caps.
- **Root CSS:** I first replaced every other new class with one main already uses (the column width inline, the palette
  bar `w-6 mx-auto`, the result grid `xl:grid-cols-2`); that took it from +32 B to +3 B. The one class left is `xl:hidden`,
  which hides the inline passage from 1280 px; nothing on main hides at that width. Avoiding it would mean deciding the
  layout in JavaScript, which is more bytes and a flash on load.
- **Console / result:** the new passage component and its logic. Loading it with `next/dynamic` only when a passage exists
  was not used: it adds loader code to every mock, with or without a set.
- WORKER-SIZE: measured at the push (cap 22,528 KiB, last deploy about 17.8 MB).

### 5.4 Offline list (28 Dec 2026, 22:17Z, 1,353 s)

`OFFLINE-LOCAL: 273/275`. The two failures were registry gaps, both fixed afterwards and now passing on their own:
ROLLBACK-CHAIN (the chain line) and GATE-LOG-ALWAYS (the class of the new live gate). The list runs again in full before
the push, after the apply and the types regeneration.

## 7. The DB turn (on the owner's "go DB")

1. CI-DB-WAIT (no ci-gates run in progress or queued).
2. Backup `node scripts/db/backup.cjs pre-192 --resilient`, verified 100%.
3. One TLS check (GitHub, Cloudflare, Supabase): public roots.
4. `--pre`, one at a time:
   - `test-passage-groups-p2a-local.cjs --pre` (192 inside a rolled-back transaction, with the 4 controls);
   - GATE-SEARCH-WIDE, the gates that name a replaced function: MOCK-MEDIUM-LIVE, MOCK-SAFETY-LIVE,
     PAY1-PUBLIC-READS-LIVE, SECTION-CHOICE-GROUP-LIVE, `db/test-importer-polish-b-local.cjs`, plus PASSAGE-GROUPS-P1-LIVE.
5. Dry run, then apply via `scripts/db/apply-migration.cjs`, verify, ledger.
6. Regenerate `types/database.ts` (`npm run db:types`), TYPES-1 green.
7. The same live gates after the apply, plus `--live`.
8. Push only on "release", after the offline list `N/N` on a quiet machine. One live dispatch: the release touches the
   database (SPEED-RULES-1).
